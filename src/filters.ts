import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas"
import type { Matrix } from "./compositor.js"
import { shadows } from "./paint-style.js"
import { textOverhang } from "./paint-text.js"
import { peer } from "./peers.js"
import { PDFContext } from "./pdf-context.js"
import { SkiaContext } from "./skia.js"
import { length, type Style } from "./style.js"
import type { Box, Rect, TextRun, Viewport } from "./types.js"

type Context = SKRSContext2D | SkiaContext | PDFContext
interface Pixels extends Viewport {
  data: Uint8ClampedArray
}
type Outsets = { left: number; right: number; top: number; bottom: number }
export interface FilterProgram {
  readonly outsets: Outsets
  pixelOutsets?(scale: number): Outsets
  applyInPlace(input: Pixels, scale: number): Pixels
}
interface Effects {
  parseFilter(
    source: string,
    options: { currentColor: string; length: (value: string) => number },
  ): FilterProgram
}
let library: Effects | undefined
const cached = new WeakMap<Style, { width: number; height: number; filter?: FilterProgram }>()
export function resolveFilter(style: Style, viewport: Viewport): FilterProgram | undefined {
  const source = style.filter
  if (!source || source === "none") return
  const found = cached.get(style)
  if (found && found.width === viewport.width && found.height === viewport.height) return found.filter
  const effects = (library ??= peer<Effects>("filter-effects-typescript"))
  let filter: FilterProgram | undefined
  try {
    filter = effects.parseFilter(source, {
      currentColor: style.color,
      length: (token) => length(token, 0, style, viewport, NaN),
    })
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  cached.set(style, { width: viewport.width, height: viewport.height, filter })
  return filter
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}
function pad(r: Rect, x: number, y: number, margin: number): Rect {
  return {
    x: r.x + x - margin,
    y: r.y + y - margin,
    width: r.width + 2 * margin,
    height: r.height + 2 * margin,
  }
}
const clips = (s: string) => /^(hidden|clip|scroll|auto)$/.test(s)

// Each filter pass rounds in device pixels. Convert its combined reach back
// to local coordinates for both ink bounds and the reverse source crop.
function margins(filter: FilterProgram, scale: number) {
  if (scale === 1 || !filter.pixelOutsets) return filter.outsets
  const { left, right, top, bottom } = filter.pixelOutsets(scale)
  return { left: left / scale, right: right / scale, top: top / scale, bottom: bottom / scale }
}

// Collect ink in the filtered element's local coordinates. Its own transform
// applies after filtering, while nested transforms apply to the source image.
function bounds(
  node: Box | TextRun,
  viewport: Viewport,
  scale: number,
  margin?: Outsets,
  matrix?: Matrix,
): Rect {
  const { style } = node
  const text = node.kind === "text"
  const base = text ? pad(node, 0, 0, Math.ceil(textOverhang(node)) + 2) : node
  let area: Rect = base
  const value = style[text ? "text-shadow" : "box-shadow"]
  if (value && value !== "none")
    for (const s of shadows(value, style, viewport)) {
      if (!s.inset) area = union(area, pad(base, s.x, s.y, Math.max(0, s.spread) + 3 * s.blur))
    }
  if (text) return area
  const clipX = clips(style["overflow-x"]),
    clipY = clips(style["overflow-y"])
  if (!clipX || !clipY)
    for (const child of node.children) {
      if (child.style.display === "none" || (child.kind === "box" && child.inverse === null)) continue
      const transform = child.kind === "box" ? child.transform : undefined
      const composed = transform && matrix ? matrix.concat(transform) : (transform ?? matrix)
      let local: Rect
      if (child.kind === "box" && child.filter) {
        // A nested filter starts its own surface at the composed scale.
        const density = composed
          ? Math.max(
              1,
              scale * Math.hypot(composed.a, composed.b),
              scale * Math.hypot(composed.c, composed.d),
            )
          : scale
        local = bounds(child, viewport, density, margins(child.filter, density))
      } else local = bounds(child, viewport, scale, undefined, composed)
      const r = transform ? transform.mapRect(local) : local
      area = union(area, {
        x: clipX ? node.x : r.x,
        y: clipY ? node.y : r.y,
        width: clipX ? node.width : r.width,
        height: clipY ? node.height : r.height,
      })
    }
  if (!margin) return area
  const { left, right, top, bottom } = margin
  return {
    x: area.x - left,
    y: area.y - top,
    width: area.width + left + right,
    height: area.height + top + bottom,
  }
}

function surface(ctx: Context, box: Box, viewport: Viewport, filter: FilterProgram) {
  const { a, b, c, d, e, f } = ctx.getTransform()
  const determinant = a * d - b * c
  if (!determinant) return
  const { width: w, height: h } = ctx.canvas
  const x = (c * f - d * e) / determinant,
    y = (b * e - a * f) / determinant
  const ux = (d * w) / determinant,
    uy = (-b * w) / determinant,
    vx = (-c * h) / determinant,
    vy = (a * h) / determinant
  const xl = x + Math.min(0, ux) + Math.min(0, vx),
    xr = xl + Math.abs(ux) + Math.abs(vx)
  const yt = y + Math.min(0, uy) + Math.min(0, vy),
    yb = yt + Math.abs(uy) + Math.abs(vy)
  const scale = Math.max(1, Math.hypot(a, b), Math.hypot(c, d))
  const margin = margins(filter, scale)
  let area = bounds(box, viewport, scale, margin)
  if (box.element === box.element.ownerDocument.documentElement) {
    area = union(area, { x: xl, y: yt, width: xr - xl, height: yb - yt })
  }
  if (area.x > xr || area.y > yb || area.x + area.width < xl || area.y + area.height < yt) return
  // Reverse the source-to-output outsets when cropping the source. A positive
  // shadow offset can pull otherwise offscreen pixels in from the left or top.
  const left = Math.floor(Math.max(area.x, xl - margin.right) * scale) - 2
  const top = Math.floor(Math.max(area.y, yt - margin.bottom) * scale) - 2
  const right = Math.ceil(Math.min(area.x + area.width, xr + margin.left) * scale) + 2
  const bottom = Math.ceil(Math.min(area.y + area.height, yb + margin.top) * scale) + 2
  const width = right - left,
    height = bottom - top
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width > 32768 ||
    height > 32768 ||
    width * height > 16 * 1024 * 1024
  )
    throw new RangeError("Filtered layer exceeds 32,768 pixels per side or 16 Mi pixels")
  return { x: left / scale, y: top / scale, width, height, scale }
}

export function filterLayers(viewport: Viewport) {
  let allocated = 0
  return (
    ctx: Context,
    box: Box,
    filter: FilterProgram,
    opacity: number,
    paint: (layer: SKRSContext2D | SkiaContext, scale: number) => void,
  ) => {
    const target = surface(ctx, box, viewport, filter)
    if (!target) return
    const { width, height, x, y, scale } = target
    allocated += width * height
    if (allocated > 32 * 1024 * 1024) throw new RangeError("Filtered layers exceed 32 Mi pixels")
    try {
      const layer =
        ctx instanceof SkiaContext
          ? new SkiaContext(width, height)
          : createCanvas(width, height).getContext("2d")
      layer.save()
      layer.scale(scale, scale)
      layer.translate(-x, -y)
      paint(layer, scale)
      layer.restore()
      const image =
        layer instanceof SkiaContext
          ? { width, height, data: layer.canvas.readPixels() }
          : layer.getImageData(0, 0, width, height)
      filter.applyInPlace(image, scale)
      if (opacity < 1) for (let i = 3; i < image.data.length; i += 4) image.data[i] *= opacity
      if (ctx instanceof SkiaContext) ctx.drawPixels(image, x, y, width / scale, height / scale)
      else if (!(layer instanceof SkiaContext)) {
        layer.putImageData(image as ReturnType<SKRSContext2D["getImageData"]>, 0, 0)
        ctx.drawImage(layer.canvas, x, y, width / scale, height / scale)
      }
    } finally {
      allocated -= width * height
    }
  }
}
