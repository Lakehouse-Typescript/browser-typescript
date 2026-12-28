import { length, type Style } from "./style.js"
import type { Box, Rect, TextRun, Viewport } from "./types.js"

export const auto = (value: string | undefined) => !value || value === "auto"
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
export const positioned = (s: Style) => s.position === "absolute" || s.position === "fixed"
export const inline = (s: Style) => (s.display ?? "inline").startsWith("inline")
export const isReplaced = (el: Element) =>
  /^(img|svg|input|select|textarea|canvas|video|iframe)$/.test(el.localName)

const lineHeights = new WeakMap<Style, number>()
export function lineHeight(style: Style) {
  let value = lineHeights.get(style)
  if (value === undefined) {
    value = resolveLineHeight(style)
    lineHeights.set(style, value)
  }
  return value
}
function resolveLineHeight(style: Style) {
  const h = style["line-height"]
  const font = parseFloat(style["font-size"])
  if (!h || h === "normal") return Math.round(font * 1.15)
  return h.endsWith("px") ? parseFloat(h) : parseFloat(h) * font
}

function resolveEdges(style: Style, basis: number, viewport: Viewport) {
  const len = (key: string) => length(style[key], basis, style, viewport)
  const side = (name: string) => len("padding-" + name) + len("border-" + name + "-width")
  const left = side("left"),
    right = side("right"),
    top = side("top"),
    bottom = side("bottom")
  const ml = len("margin-left"),
    mr = len("margin-right"),
    mt = len("margin-top"),
    mb = len("margin-bottom")
  return { left, right, top, bottom, ml, mr, mt, mb, horizontal: left + right, vertical: top + bottom }
}
export type Edges = Readonly<ReturnType<typeof resolveEdges>>

// A row and its parent both need the same margins. Keep the last containing
// width for each immutable computed style, including the viewport for vw/vh.
const edgeCache = new WeakMap<Style, { basis: number; width: number; height: number; edges: Edges }>()
export function edges(style: Style, basis: number, viewport: Viewport): Edges {
  const last = edgeCache.get(style)
  if (last && last.basis === basis && last.width === viewport.width && last.height === viewport.height)
    return last.edges
  const result = resolveEdges(style, basis, viewport)
  edgeCache.set(style, { basis, width: viewport.width, height: viewport.height, edges: result })
  return result
}

// Siblings often share a computed style. Auto sizing then depends only on
// border and padding widths, already resolved against their containing block.
const autoSizes = new Map<
  number,
  { preferred: number; min: number; max: number; limit: (n: number) => number }
>()
// Sizes used by the formatting contexts are always border-box sizes.
export function sizing(
  style: Style,
  axis: "width" | "height",
  extras: number,
  basis: number,
  viewport: Viewport,
) {
  if (
    auto(style[axis]) &&
    auto(style["min-" + axis]) &&
    (!style["max-" + axis] || style["max-" + axis] === "none")
  ) {
    let entry = autoSizes.get(extras)
    if (!entry) {
      entry = { preferred: NaN, min: extras, max: Infinity, limit: (n) => Math.max(n, extras) }
      if (autoSizes.size >= 64) autoSizes.clear()
      autoSizes.set(extras, entry)
    }
    return entry
  }
  const size = (name: string, fallback: number) => {
    const value = style[name]
    if (!Number.isFinite(basis) && value?.includes("%")) return fallback
    const n = length(value, basis, style, viewport, NaN)
    return Number.isFinite(n)
      ? Math.max(extras, style["box-sizing"] === "border-box" ? n : n + extras)
      : fallback
  }
  const min = size("min-" + axis, extras)
  const max = size("max-" + axis, Infinity)
  return { preferred: size(axis, NaN), min, max, limit: (n: number) => clamp(n, min, max) }
}

export function move(child: Box | TextRun, dx: number, dy: number) {
  if (!dx && !dy) return
  child.x += dx
  child.y += dy
  if (child.kind === "box") {
    child.content.x += dx
    child.content.y += dy
    for (const c of child.children) move(c, dx, dy)
  }
}
export function place(child: Box | TextRun, x: number, y: number) {
  move(child, x - child.x, y - child.y)
}

export function alignment(mode: string | undefined, space: number, n: number) {
  switch (mode) {
    case "space-between":
      return { start: 0, gap: n > 1 ? Math.max(0, space) / (n - 1) : 0 }
    case "space-around":
      return { start: space / (2 * n), gap: Math.max(0, space) / n }
    case "space-evenly":
      return { start: space / (n + 1), gap: Math.max(0, space) / (n + 1) }
    case "center":
      return { start: space / 2, gap: 0 }
    case "right":
    case "end":
    case "flex-end":
    case "self-end":
      return { start: space, gap: 0 }
    default:
      return { start: 0, gap: 0 }
  }
}

export function bounds(rects: Rect[]): Rect | null {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const rect of rects) {
    x = Math.min(x, rect.x)
    y = Math.min(y, rect.y)
    right = Math.max(right, rect.x + rect.width)
    bottom = Math.max(bottom, rect.y + rect.height)
  }
  return rects.length ? { x, y, width: right - x, height: bottom - y } : null
}

export type ItemLayout = (element: Element, width?: number, height?: number, area?: Viewport) => Box
export interface Item {
  element: Element
  style: Style
  edge: Edges
  intrinsic: (minimum?: boolean) => number
}
