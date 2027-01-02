import { PDFContext } from "./pdf-context.js"
import { filterLayers } from "./filters.js"
import { createCanvas, type Canvas, type SKRSContext2D as Context } from "@napi-rs/canvas"
import { SkiaContext } from "./skia.js"
import type { Renderer, PixelFrame } from "./public.js"
import { clipOverflow, drawBox, paddingFrame } from "./paint-box.js"
import { background } from "./paint-style.js"
import { drawText } from "./paint-text.js"
import { visibility, type Clip } from "./paint-visible.js"
import { paintOpacity, paintOrder } from "./stacking.js"
import type { Box, Viewport } from "./types.js"

export { paintOrder } from "./stacking.js"
export { measure } from "./paint-text.js"

export interface PaintOptions {
  renderer?: Renderer
  layoutViewport?: Viewport
  scrollX?: number
  scrollY?: number
  scale?: number
  background?: string
}

export function canvasBackground(root: Box) {
  if (root.element.localName !== "html") return
  const image = root.style["background-image"]
  const color = root.style["background-color"]
  const clear =
    !color ||
    /^(transparent|#[\da-f]{3}0|#[\da-f]{6}00|(?:rgba?|hsla?)\(.*[,/]\s*0(?:\.0+)?%?\))$/i.test(color)
  if (!clear || (image && image !== "none")) return root
  return root.children.find(
    (child): child is Box => child.kind === "box" && child.element.localName === "body",
  )
}

type Sheet = Viewport & { margin: number; blank?: boolean }
export function paint(root: Box, viewport: Viewport, options: PaintOptions = {}, sheet?: Sheet): Uint8Array {
  const context = renderSurface(root, viewport, options, sheet)
  return context instanceof SkiaContext
    ? context.canvas.encodeToBytes()
    : context.canvas.toBuffer("image/png")
}

export function paintPixels(root: Box, viewport: Viewport, options: PaintOptions): PixelFrame {
  const context = renderSurface(root, viewport, options)
  const { width, height } = context.canvas
  // Native ImageData uses an external buffer. Give both renderers transferable storage.
  const data =
    context instanceof SkiaContext
      ? context.canvas.readPixels()
      : context.getImageData(0, 0, width, height).data.slice()
  return { width, height, data }
}

function renderSurface(root: Box, viewport: Viewport, options: PaintOptions, sheet?: Sheet) {
  const { scale = 1, scrollX = 0, scrollY = 0 } = options
  const size = sheet ?? viewport
  const width = Math.round(size.width * scale),
    height = Math.round(size.height * scale)
  if (
    ![width, height, scale].every((n) => Number.isFinite(n) && n > 0) ||
    width > 32768 ||
    height > 32768 ||
    width * height > 32 * 1024 * 1024
  ) {
    throw new RangeError(
      "Expected a positive scale and image dimensions up to 32,768 pixels per side and 32 Mi pixels total",
    )
  }
  if (!Number.isFinite(scrollX) || !Number.isFinite(scrollY))
    throw new RangeError("Expected finite scroll coordinates")
  if (options.renderer && options.renderer !== "native" && options.renderer !== "skia-typescript")
    throw new TypeError("Expected renderer to be native or skia-typescript")
  const context =
    options.renderer === "skia-typescript"
      ? new SkiaContext(width, height)
      : createCanvas(width, height).getContext("2d")
  if (sheet) {
    context.fillStyle = "white"
    context.fillRect(0, 0, width, height)
    context.translate(sheet.margin * scale, sheet.margin * scale)
    context.beginPath()
    context.rect(0, 0, viewport.width * scale, viewport.height * scale)
    context.clip()
  }
  if (!sheet?.blank) paintTo(context, root, viewport, options)
  return context
}

export function paintTo(
  context: Context | SkiaContext | PDFContext,
  root: Box,
  viewport: Viewport,
  options: PaintOptions,
) {
  const { scale = 1, scrollX = 0, scrollY = 0, layoutViewport = viewport } = options
  const { width, height } = context.canvas
  context.fillStyle = options.background ?? "white"
  context.fillRect(0, 0, width, height)
  if (!(context instanceof PDFContext)) context.scale(scale, scale)
  const propagated = canvasBackground(root)
  function paintBackground(ctx: Context | SkiaContext | PDFContext) {
    if (!propagated) return
    const tile =
      propagated.style["background-attachment"] === "fixed"
        ? { x: 0, y: 0, ...layoutViewport }
        : { x: root.x - scrollX, y: root.y - scrollY, width: root.width, height: root.height }
    background(ctx, { x: 0, y: 0, ...viewport }, propagated.style, layoutViewport, tile)
  }
  if (!root.filter) paintBackground(context)
  context.translate(-scrollX, -scrollY)
  const { visible, childClip } = visibility(layoutViewport, scrollX, scrollY, scale)
  const filtered = filterLayers(layoutViewport)

  // Raster backends composite an entire subtree at once. Reuse the native layers
  // between siblings and bound the pixel allocation for nested transparency.
  const layers: Canvas[] = []
  function render(
    parent: Context | SkiaContext | PDFContext,
    box: Box,
    fixed: boolean,
    depth: number,
    clip: Clip | undefined,
    density: number,
  ) {
    const { style } = box
    if (style.display === "none" || box.inverse === null) return
    const opacity = paintOpacity(style)
    if (opacity <= 0) return
    let ctx = parent
    const isolated = opacity < 1 && !box.filter
    if (isolated) {
      const { width, height } = parent.canvas
      if (!(parent instanceof PDFContext) && (depth + 1) * width * height > 64 * 1024 * 1024)
        throw new RangeError("Opacity layers exceed 64 Mi pixels")
      if (parent instanceof SkiaContext || parent instanceof PDFContext) parent.beginLayer(opacity)
      else {
        let layer = layers[depth]
        if (!layer || layer.width !== width || layer.height !== height)
          layer = layers[depth] = createCanvas(width, height)
        ctx = layer.getContext("2d")
        ctx.clearRect(0, 0, width, height)
      }
    }
    ctx.save()
    if (isolated && !(ctx instanceof SkiaContext || ctx instanceof PDFContext))
      ctx.setTransform(parent.getTransform())
    if (style.position === "fixed" && !box.fixedToAncestor && !fixed) {
      ctx.translate(scrollX, scrollY)
      fixed = true
    }
    if (box.transform) {
      const { a, b, c, d, e, f } = box.transform
      ctx.transform(a, b, c, d, e, f)
    }
    if (ctx instanceof PDFContext) ctx.link(box)
    if (box.filter) {
      if (ctx instanceof PDFContext) ctx.filteredLinks(box)
      filtered(ctx, box, box.filter, opacity, (layer, scale) =>
        contents(layer, box, fixed, depth, undefined, scale),
      )
    } else contents(ctx, box, fixed, depth + Number(isolated), clip, density)
    ctx.restore()
    if (isolated && (parent instanceof SkiaContext || parent instanceof PDFContext)) parent.endLayer()
    else if (isolated && !(parent instanceof SkiaContext || parent instanceof PDFContext)) {
      parent.save()
      parent.resetTransform()
      parent.globalAlpha = opacity
      parent.drawImage(layers[depth], 0, 0)
      parent.restore()
    }
  }
  function contents(
    ctx: Context | SkiaContext | PDFContext,
    box: Box,
    fixed: boolean,
    depth: number,
    clip: Clip | undefined,
    density: number,
  ) {
    // A root filter includes the canvas background, even when its color was
    // propagated from the body. A filter on the body alone leaves it in place.
    if (box === root && box.filter) {
      ctx.save()
      ctx.translate(scrollX, scrollY)
      paintBackground(ctx)
      ctx.restore()
    }
    drawBox(ctx, box, layoutViewport, density, box === propagated)
    const children = paintOrder(box)
    const area = clip && children.length ? childClip(box, clip, fixed) : clip
    for (const child of children) {
      if (area && !visible(child, area, fixed)) continue
      if (child.kind === "text") drawText(ctx, child, layoutViewport, density)
      else if (child.paintClips) {
        ctx.save()
        for (const ancestor of child.paintClips)
          clipOverflow(ctx, ancestor, paddingFrame(ancestor, layoutViewport, density))
        render(ctx, child, fixed, depth, area, density)
        ctx.restore()
      } else render(ctx, child, fixed, depth, area, density)
    }
  }

  render(context, root, false, 0, { left: 0, top: 0, right: width / scale, bottom: height / scale }, scale)
}
