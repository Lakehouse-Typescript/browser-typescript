import { clips } from "./stacking.js"
import { Vector } from "./vector.js"
import { columnRules } from "./fragmentation.js"
import { canvasPixels } from "./dom-canvas.js"
import { PDFContext } from "./pdf-context.js"
import { SkiaContext } from "./skia.js"
import type { SKRSContext2D } from "@napi-rs/canvas"
import { list } from "postcss"
import { length, type Style } from "./style.js"
import { background, color, shadows } from "./paint-style.js"
import type { Box, Rect, Viewport } from "./types.js"

type Context = SKRSContext2D | SkiaContext | PDFContext
const sides = ["top", "right", "bottom", "left"]
const corners = ["top-left", "top-right", "bottom-right", "bottom-left"]
interface Frame extends Rect {
  radii: { x: number; y: number }[]
}

function frame(box: Box, viewport: Viewport, scale: number): Frame {
  // Snap opposing edges independently. Adjacent fractional boxes then share a pixel boundary.
  const snap = (n: number) => Math.round(n * scale) / scale
  const x = snap(box.x)
  const y = snap(box.y)
  const width = snap(box.x + box.width) - x
  const height = snap(box.y + box.height) - y
  const { style } = box
  const radii = corners.map((corner) => {
    const value = style[`border-${corner}-radius`]
    if (!value || value === "0px" || value === "0") return { x: 0, y: 0 }
    const [rx, ry = rx] = list.space(value)
    return {
      x: Math.max(0, length(rx, width, style, viewport)),
      y: Math.max(0, length(ry, height, style, viewport)),
    }
  })
  // CSS scales all corners together when any pair would overlap.
  const fit = (space: number, total: number) => (total > 0 ? space / total : 1)
  const ratio = Math.min(
    1,
    fit(width, radii[0].x + radii[1].x),
    fit(width, radii[2].x + radii[3].x),
    fit(height, radii[0].y + radii[3].y),
    fit(height, radii[1].y + radii[2].y),
  )
  if (ratio < 1)
    for (const r of radii) {
      r.x *= ratio
      r.y *= ratio
    }
  return { x, y, width, height, radii }
}

function inset(rect: Frame, [top, right = top, bottom = top, left = right]: number[]): Frame {
  const { x, y, width, height, radii } = rect
  return {
    x: x + left,
    y: y + top,
    width: Math.max(0, width - left - right),
    height: Math.max(0, height - top - bottom),
    radii: radii.map((r, i) => ({
      x: r.x ? Math.max(0, r.x - (i === 0 || i === 3 ? left : right)) : 0,
      y: r.y ? Math.max(0, r.y - (i < 2 ? top : bottom)) : 0,
    })),
  }
}

// Use the same corner radii and border insets for hit testing and inspection as for painting.
export function paddingFrame(box: Box, viewport: Viewport, scale = 1) {
  return inset(frame(box, viewport, scale), borderWidths(box, viewport))
}

function borderWidths(box: Box, viewport: Viewport) {
  return sides.map((side) => length(box.style["border-" + side + "-width"], box.width, box.style, viewport))
}

// Reflow creates new boxes. Sticky scrolling can move an existing box, in
// which case both the snapped edges and the fitted corner radii can change.
const hitFrames = new WeakMap<Box, { x: number; y: number; outer: Frame; padding?: Frame }>()
export function insideFrame(box: Box, viewport: Viewport, x: number, y: number, padding = false) {
  const clipX = !padding || clips(box, "x")
  const clipY = !padding || clips(box, "y")
  if (!clipX && !clipY) return true
  let cached = hitFrames.get(box)
  if (!cached || cached.x !== box.x || cached.y !== box.y) {
    cached = { x: box.x, y: box.y, outer: frame(box, viewport, 1) }
    hitFrames.set(box, cached)
  }
  const rect = padding ? (cached.padding ??= inset(cached.outer, borderWidths(box, viewport))) : cached.outer
  const dx = x - rect.x,
    dy = y - rect.y
  if ((clipX && (dx < 0 || dx >= rect.width)) || (clipY && (dy < 0 || dy >= rect.height))) return false
  if (!clipX || !clipY) return true
  for (let i = 0; i < rect.radii.length; i++) {
    const r = rect.radii[i]
    if (!r.x || !r.y) continue
    const u = i === 0 || i === 3 ? dx : rect.width - dx
    const v = i < 2 ? dy : rect.height - dy
    if (u < r.x && v < r.y && ((r.x - u) / r.x) ** 2 + ((r.y - v) / r.y) ** 2 > 1) return false
  }
  return true
}

function trace(ctx: Context, { x, y, width, height, radii }: Frame) {
  if (width <= 0 || height <= 0) return
  if (radii.some((r) => r.x && r.y)) ctx.roundRect(x, y, width, height, radii)
  else ctx.rect(x, y, width, height)
}

function clip(ctx: Context, frame: Frame) {
  ctx.beginPath()
  trace(ctx, frame)
  ctx.clip()
}

function border(ctx: Context, style: Style, outer: Frame, inner: Frame, widths: number[]) {
  if (widths.every((w) => w <= 0)) return
  const colors = sides.map((side) => color(style[`border-${side}-color`], style))
  const patterns = sides.map((side) => style[`border-${side}-style`] || "none")
  ctx.save()
  ctx.beginPath()
  trace(ctx, outer)
  trace(ctx, inner)
  ctx.clip("evenodd")
  const uniform = colors.every((c) => c === colors[0]) && patterns.every((p) => p === patterns[0])
  if (uniform && patterns[0] === "solid") {
    ctx.fillStyle = colors[0]
    ctx.fillRect(outer.x, outer.y, outer.width, outer.height)
  } else {
    // Join adjacent colors along the line between each outer and inner corner.
    const points = (r: Frame) => [
      [r.x, r.y],
      [r.x + r.width, r.y],
      [r.x + r.width, r.y + r.height],
      [r.x, r.y + r.height],
    ]
    const a = points(outer),
      b = points(inner)
    for (let i = 0; i < sides.length; ++i) {
      const w = widths[i]
      if (!w || patterns[i] === "hidden" || patterns[i] === "none") continue
      const next = (i + 1) % sides.length
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(a[i][0], a[i][1])
      for (const [x, y] of [a[next], b[next], b[i]]) ctx.lineTo(x, y)
      ctx.closePath()
      ctx.clip()
      ctx.fillStyle = colors[i]
      if (patterns[i] === "dotted" || patterns[i] === "dashed") {
        ctx.strokeStyle = colors[i]
        ctx.lineWidth = w
        if (patterns[i] === "dotted") {
          ctx.lineCap = "round"
          ctx.setLineDash([0, 2 * w])
        } else ctx.setLineDash([3 * w, 2 * w])
        ctx.beginPath()
        trace(
          ctx,
          inset(
            outer,
            widths.map((n) => n / 2),
          ),
        )
        ctx.stroke()
      } else if (patterns[i] === "double" && w >= 3) {
        ctx.beginPath()
        trace(ctx, outer)
        trace(
          ctx,
          inset(
            outer,
            widths.map((n) => n / 3),
          ),
        )
        trace(
          ctx,
          inset(
            outer,
            widths.map((n) => (2 * n) / 3),
          ),
        )
        trace(ctx, inner)
        ctx.fill("evenodd")
      } else ctx.fillRect(outer.x, outer.y, outer.width, outer.height)
      ctx.restore()
    }
  }
  ctx.restore()
}

// A one-axis overflow clip and an even-odd shadow need an outside rectangle
// in local coordinates, even after the viewport has rotated or flipped.
function localViewport(ctx: Context) {
  const { a, b, c, d, e, f } = ctx.getTransform()
  const { width, height } = ctx.canvas
  const det = a * d - b * c
  const x = (c * f - d * e) / det,
    y = (b * e - a * f) / det
  const ux = (d * width) / det,
    uy = (-b * width) / det
  const vx = (-c * height) / det,
    vy = (a * height) / det
  return {
    x: x + Math.min(0, ux) + Math.min(0, vx),
    y: y + Math.min(0, uy) + Math.min(0, vy),
    width: Math.abs(ux) + Math.abs(vx),
    height: Math.abs(uy) + Math.abs(vy),
  }
}

function drawShadows(ctx: Context, box: Frame, values: ReturnType<typeof shadows>, scale: number) {
  for (const shadow of values) {
    ctx.save()
    const d = shadow.inset ? shadow.spread : -shadow.spread
    const shifted = inset(box, [d])
    shifted.x += shadow.x
    shifted.y += shadow.y
    // Clip away the source shape so a transparent background stays transparent.
    const view = localViewport(ctx)
    const outside = () => ctx.rect(view.x, view.y, view.width, view.height)
    ctx.beginPath()
    if (!shadow.inset) outside()
    trace(ctx, box)
    ctx.clip("evenodd")
    ctx.beginPath()
    if (shadow.inset) outside()
    trace(ctx, shifted)
    ctx.fillStyle = shadow.color
    if (shadow.blur) ctx.filter = `blur(${(shadow.blur * scale) / 2}px)`
    ctx.fill("evenodd")
    ctx.restore()
  }
}

function drawImage(
  ctx: Context,
  box: Box,
  content: Frame,
  viewport: Viewport,
  image: Box["image"] | ReturnType<typeof canvasPixels>,
  scale: number,
) {
  const { style } = box
  if (!image || !image.width || !image.height || !content.width || !content.height) return
  const { x, y, width, height } = content
  const sx = width / image.width,
    sy = height / image.height
  let w = width,
    h = height
  const fit = style["object-fit"]
  if (fit && fit !== "fill") {
    const ratio =
      fit === "cover"
        ? Math.max(sx, sy)
        : fit === "none"
          ? 1
          : fit === "scale-down"
            ? Math.min(1, sx, sy)
            : Math.min(sx, sy)
    w = image.width * ratio
    h = image.height * ratio
  }
  let [px, py = "50%"] = list.space(style["object-position"] || "50% 50%")
  if (/^(top|bottom)$/.test(px) || /^(left|right)$/.test(py)) [px, py] = [py, px]
  function position(value: string, remaining: number) {
    if (value === "left" || value === "top") return 0
    if (value === "right" || value === "bottom") return remaining
    return length(value, remaining, style, viewport, remaining / 2)
  }
  ctx.save()
  clip(ctx, content)
  ctx.imageSmoothingEnabled = !/^(pixelated|crisp-edges)$/.test(style["image-rendering"])
  const left = x + position(px, width - w),
    top = y + position(py, height - h)
  if (image instanceof Vector) {
    if (ctx instanceof PDFContext || ctx instanceof SkiaContext)
      ctx.drawPicture(image.picture(w, h), left, top)
    else {
      const matrix = box.world
      const sx = matrix ? Math.hypot(matrix.a, matrix.b) : 1,
        sy = matrix ? Math.hypot(matrix.c, matrix.d) : 1
      // Apply nonuniform CSS scaling after SVG viewBox fitting.
      const density = scale * Math.max(sx, sy)
      const raster = image.raster(w * density, h * density)
      ctx.drawImage(raster, left, top, w, h)
    }
  } else ctx.drawImage(image, left, top, w, h)
  ctx.restore()
}

function drawControl(ctx: Context, box: Box) {
  const { x, y, width, height, element, style } = box
  if (style.appearance === "none" || style["-webkit-appearance"] === "none") return
  if (element.localName === "select" && !(element as HTMLSelectElement).multiple) {
    const x0 = x + width - 10,
      y0 = y + height / 2
    ctx.beginPath()
    ctx.moveTo(x0 - 4, y0 - 2)
    ctx.lineTo(x0, y0 + 2)
    ctx.lineTo(x0 + 4, y0 - 2)
    ctx.lineWidth = 1.5
    ctx.strokeStyle = style.color || "black"
    ctx.stroke()
  }
  if (element.localName !== "input") return
  const input = element as HTMLInputElement
  if (input.type !== "radio" && input.type !== "checkbox") return
  const radio = input.type === "radio"
  const checked = input.checked || input.indeterminate
  const accent = style["accent-color"]
  const ink = !accent || accent === "auto" ? "#0075ff" : color(accent, style)
  const size = Math.min(width, height)
  if (size < 2) return
  ctx.translate(x + (width - size) / 2, y + (height - size) / 2)
  ctx.beginPath()
  ctx.roundRect(0.5, 0.5, size - 1, size - 1, radio ? size / 2 : 2)
  ctx.lineWidth = 1
  ctx.fillStyle = checked && !radio ? ink : "white"
  ctx.strokeStyle = checked ? ink : "#767676"
  ctx.fill()
  ctx.stroke()
  if (!checked) return
  ctx.beginPath()
  if (radio) {
    ctx.fillStyle = ink
    ctx.arc(size / 2, size / 2, size * 0.3, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.strokeStyle = "white"
    ctx.lineWidth = size * 0.16
    ctx.moveTo(size * 0.2, size * 0.5)
    if (!input.indeterminate) ctx.lineTo(size * 0.42, size * 0.73)
    ctx.lineTo(size * 0.8, size * (input.indeterminate ? 0.5 : 0.27))
    ctx.stroke()
  }
}

function drawColumnRules(
  ctx: Context,
  box: Box,
  rules: NonNullable<ReturnType<typeof columnRules>>,
  viewport: Viewport,
) {
  const { style, content } = box
  const pattern = style["column-rule-style"]
  if (!pattern || pattern === "none" || pattern === "hidden") return
  const value = style["column-rule-width"] ?? "medium"
  const width =
    value === "thin"
      ? 1
      : value === "medium"
        ? 3
        : value === "thick"
          ? 5
          : length(value, content.width, style, viewport)
  if (width <= 0) return
  ctx.save()
  const ink = color(style["column-rule-color"], style)
  ctx.fillStyle = ink
  ctx.strokeStyle = ink
  ctx.lineWidth = width
  if (pattern === "dotted") {
    ctx.lineCap = "round"
    ctx.setLineDash([0, 2 * width])
  } else if (pattern === "dashed") ctx.setLineDash([3 * width, 2 * width])
  for (const rule of rules) {
    const x = content.x + rule.x,
      y = content.y + rule.y
    if (pattern === "dashed" || pattern === "dotted") {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x, y + rule.height)
      ctx.stroke()
    } else if (pattern === "double" && width >= 3) {
      ctx.fillRect(x - width / 2, y, width / 3, rule.height)
      ctx.fillRect(x + width / 6, y, width / 3, rule.height)
    } else ctx.fillRect(x - width / 2, y, width, rule.height)
  }
  ctx.restore()
}

export function drawBox(ctx: Context, box: Box, viewport: Viewport, scale: number, propagated: boolean) {
  const { style, content } = box
  const control = /^(input|textarea|select)$/.test(box.element.localName)
  const clipX = clips(box, "x"),
    clipY = clips(box, "y")
  const hasBackground =
    !propagated &&
    ((style["background-color"] && style["background-color"] !== "transparent") ||
      (style["background-image"] && style["background-image"] !== "none"))
  const shadow = style["box-shadow"] && style["box-shadow"] !== "none"
  const hasBorders = sides.some((side) => {
    const width = style[`border-${side}-width`]
    return width && width !== "0px" && width !== "0"
  })
  const image = box.element.localName === "canvas" ? canvasPixels(box.element) : box.image
  const rules = style["column-rule-style"] ? columnRules(box) : undefined
  if (!rules && !control && !image && !clipX && !clipY && !hasBackground && !shadow && !hasBorders) return
  const outer = frame(box, viewport, scale)
  const widths = hasBorders ? borderWidths(box, viewport) : []
  const padding = hasBorders ? inset(outer, widths) : outer
  if (style.visibility !== "hidden" && style.visibility !== "collapse" && box.width > 0 && box.height > 0) {
    const inner =
      image || style["background-clip"] === "content-box"
        ? inset(outer, [
            content.y - box.y,
            box.x + box.width - content.x - content.width,
            box.y + box.height - content.y - content.height,
            content.x - box.x,
          ])
        : padding
    const values = shadow ? shadows(style["box-shadow"], style, viewport) : undefined
    if (values)
      drawShadows(
        ctx,
        outer,
        values.filter((s) => !s.inset),
        scale,
      )
    if (hasBackground) {
      ctx.save()
      const target =
        style["background-clip"] === "padding-box"
          ? padding
          : style["background-clip"] === "content-box"
            ? inner
            : outer
      clip(ctx, target)
      background(ctx, outer, style, viewport)
      ctx.restore()
    }
    if (values)
      drawShadows(
        ctx,
        padding,
        values.filter((s) => s.inset),
        scale,
      )
    if (hasBorders) border(ctx, style, outer, padding, widths)
    if (rules) drawColumnRules(ctx, box, rules, viewport)
    if (image) drawImage(ctx, box, inner, viewport, image, scale)
    if (control) {
      ctx.save()
      drawControl(ctx, box)
      ctx.restore()
    }
  }
  if (control) {
    // Control labels are local to their widgets, even when their value exceeds the field width.
    if (box.element.localName === "select" && !(box.element as HTMLSelectElement).multiple) {
      padding.width = Math.max(0, padding.width - 18)
    }
    clip(ctx, padding)
    return
  }
  if (clipX || clipY) clipOverflow(ctx, box, padding)
}

export function clipOverflow(ctx: Context, box: Box, padding: Frame) {
  const clipX = clips(box, "x"),
    clipY = clips(box, "y")
  if (clipX && clipY) clip(ctx, padding)
  else if (clipX || clipY) {
    const view = localViewport(ctx)
    ctx.beginPath()
    ctx.rect(
      clipX ? padding.x : view.x,
      clipY ? padding.y : view.y,
      clipX ? padding.width : view.width,
      clipY ? padding.height : view.height,
    )
    ctx.clip()
  }
}
