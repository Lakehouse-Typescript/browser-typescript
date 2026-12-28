import type { PDFContext } from "./pdf-context.js"
import type { SkiaContext } from "./skia.js"
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas"
import { list } from "postcss"
import { length, type Style } from "./style.js"
import type { Rect, Viewport } from "./types.js"

export function color(value: string | undefined, style: Style) {
  return value && value.toLowerCase() !== "currentcolor" ? value : style.color || "black"
}

export function shadows(value: string | undefined, style: Style, viewport: Viewport) {
  if (!value || value === "none") return []
  return list
    .comma(value)
    .reverse()
    .flatMap((part) => {
      const dimensions: number[] = []
      let ink = style.color || "black"
      let inset = false
      for (const token of list.space(part)) {
        const n = length(token, 0, style, viewport, NaN)
        if (token === "inset") inset = true
        else if (Number.isFinite(n)) dimensions.push(n)
        else ink = color(token, style)
      }
      if (dimensions.length < 2) return []
      const [x, y, blur = 0, spread = 0] = dimensions
      return [{ x, y, blur: Math.max(0, blur), spread, color: ink, inset }]
    })
}

function gradientDirection(value: string, { width, height }: Rect) {
  const angle = /^([+-]?(?:\d*\.)?\d+)(deg|rad|turn|grad)$/.exec(value)
  if (angle) {
    const factor = { deg: Math.PI / 180, rad: 1, turn: Math.PI * 2, grad: Math.PI / 200 }
    const a = Number(angle[1]) * factor[angle[2] as keyof typeof factor]
    return { dx: Math.sin(a), dy: -Math.cos(a) }
  }
  if (!value.startsWith("to ")) return
  const x = value.includes("right") ? 1 : value.includes("left") ? -1 : 0
  const y = value.includes("bottom") ? 1 : value.includes("top") ? -1 : 0
  // The gradient line is perpendicular to the diagonal between the other two corners.
  const diagonal = Math.hypot(width, height)
  return x && y ? { dx: (x * height) / diagonal, dy: (y * width) / diagonal } : { dx: x, dy: y }
}

function gradient(
  ctx: SKRSContext2D | SkiaContext | PDFContext,
  value: string,
  rect: Rect,
  style: Style,
  viewport: Viewport,
) {
  const match = /^linear-gradient\((.*)\)$/is.exec(value)
  if (!match) return
  const parts = list.comma(match[1])
  if (parts.length < 2) return
  const direction = gradientDirection(parts[0].toLowerCase(), rect)
  if (direction) parts.shift()
  const { dx, dy } = direction ?? { dx: 0, dy: 1 }
  const { x, y, width, height } = rect
  const span = Math.abs(width * dx) + Math.abs(height * dy)
  if (!span) return

  const stops = parts.flatMap((part) => {
    const [ink, ...positions] = list.space(part)
    return (positions.length ? positions : [""]).map((position) => ({
      ink: color(ink, style),
      offset: length(position, span, style, viewport, NaN) / span,
    }))
  })
  if (stops.length < 2) return
  const last = stops.length - 1
  if (!Number.isFinite(stops[0].offset)) stops[0].offset = 0
  if (!Number.isFinite(stops[last].offset)) stops[last].offset = 1
  let previous = 0
  for (let i = 1; i <= last; ++i) {
    if (!Number.isFinite(stops[i].offset)) continue
    const start = stops[previous].offset
    const end = (stops[i].offset = Math.max(start, stops[i].offset))
    for (let j = previous + 1; j < i; ++j) {
      stops[j].offset = start + ((end - start) * (j - previous)) / (i - previous)
    }
    previous = i
  }
  // Expanding the line keeps off-box color stops meaningful on the visible portion.
  const from = Math.min(0, stops[0].offset),
    to = Math.max(1, stops[last].offset)
  const cx = x + width / 2,
    cy = y + height / 2
  const paint = ctx.createLinearGradient(
    cx + (from - 0.5) * span * dx,
    cy + (from - 0.5) * span * dy,
    cx + (to - 0.5) * span * dx,
    cy + (to - 0.5) * span * dy,
  )
  try {
    for (const stop of stops) paint.addColorStop((stop.offset - from) / (to - from), stop.ink)
  } catch {
    return
  }
  return paint
}

export function background(
  ctx: SKRSContext2D | SkiaContext | PDFContext,
  rect: Rect,
  style: Style,
  viewport: Viewport,
  tile = rect,
) {
  const { x, y, width, height } = rect
  if (width <= 0 || height <= 0) return
  const base = style["background-color"]
  if (base && base !== "transparent") {
    ctx.fillStyle = color(base, style)
    ctx.fillRect(x, y, width, height)
  }
  const images = style["background-image"]
  if (!images || images === "none" || tile.width <= 0 || tile.height <= 0) return
  // The page canvas can extend past the root box. Repeat a short document's
  // gradient at its original size, with at most one screenshot-sized tile.
  if (tile.width < width || tile.height < height) {
    const sx = ctx.canvas.width / width,
      sy = ctx.canvas.height / height
    const tw = Math.round(tile.width * sx),
      th = Math.round(tile.height * sy)
    if (tw < 1 || th < 1) return
    if (tw <= ctx.canvas.width && th <= ctx.canvas.height) {
      const layer = createCanvas(tw, th)
      const brush = layer.getContext("2d")
      brush.scale(sx, sy)
      background(
        brush,
        { x: 0, y: 0, width: tile.width, height: tile.height },
        { ...style, "background-color": "transparent" },
        viewport,
      )
      const repeatX = style["background-repeat-x"] !== "no-repeat"
      const repeatY = style["background-repeat-y"] !== "no-repeat"
      const pattern = ctx.createPattern(
        layer,
        repeatX ? (repeatY ? "repeat" : "repeat-x") : repeatY ? "repeat-y" : "no-repeat",
      )
      if (pattern) {
        pattern.setTransform({ a: 1 / sx, d: 1 / sy, e: tile.x, f: tile.y })
        ctx.fillStyle = pattern
        ctx.fillRect(x, y, width, height)
      }
      return
    }
  }
  for (const value of list.comma(images).reverse()) {
    const paint = gradient(ctx, value, tile, style, viewport)
    if (paint) {
      ctx.fillStyle = paint
      ctx.fillRect(x, y, width, height)
    }
  }
}
