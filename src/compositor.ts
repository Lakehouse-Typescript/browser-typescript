import { peer } from "./peers.js"
import { isReplaced } from "./geometry.js"
import { length } from "./style.js"
import type { Box, Rect, TextRun, Viewport } from "./types.js"

// Keep the native-only installation independent of the optional public types.
export interface Matrix {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
  concat(other: Matrix): Matrix
  inverse(): Matrix | null
  mapPoint(x: number, y: number): { x: number; y: number }
  mapRect(rect: Rect): Rect
}
interface Compositor {
  resolveTransform(
    style: Box["style"],
    reference: Rect,
    resolve: (value: string, basis: number) => number,
  ): Matrix | undefined
}

export function createCompositor() {
  const { resolveTransform } = peer<Compositor>("compositor-typescript")
  return (box: Box, viewport: Viewport) => {
    const s = box.style
    if (s.display === "inline" && !isReplaced(box.element)) return
    if (!(s.transform || s.translate || s.rotate || s.scale)) return
    const reference = /^(content-box|fill-box)$/.test(s["transform-box"]) ? box.content : box
    return resolveTransform(s, reference, (value, basis) => length(value, basis, s, viewport, NaN))
  }
}

export type TransformResolver = ReturnType<typeof createCompositor>

// Layout coordinates stay in document space. Compose once per fragment so a
// client rect, hit test, text range and paint traversal all use the same mapping.
export function project(node: Box | TextRun, parent?: Matrix) {
  const local = node.kind === "box" ? node.transform : undefined
  const world = local && parent ? parent.concat(local) : (local ?? parent)
  if (world) {
    node.world = world
    node.projected = world.mapRect(node)
    if (node.kind === "box") node.inverse = world.inverse()
  }
  return world
}

export function visualBox(node: Box | TextRun): Rect {
  return node.projected ?? node
}
export function mapped(node: Box | TextRun, rect: Rect): Rect {
  return node.world?.mapRect(rect) ?? rect
}
