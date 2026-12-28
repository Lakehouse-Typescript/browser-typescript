import { list } from "postcss"
import { isReplaced } from "./geometry.js"
import { length } from "./style.js"
import type { Box, Viewport } from "./types.js"

type Offset = NonNullable<Box["translation"]>

// A pure translation has the same offset for every transform origin. Reject
// a mixed function list as a unit, since other transforms can change its axes.
export function translation(box: Box, viewport: Viewport): Offset | undefined {
  const { style } = box
  const individual = style.translate
  const functions = style.transform
  if ((!individual || individual === "none") && (!functions || functions === "none")) return
  if (style.display === "inline" && !isReplaced(box.element)) return
  const { width, height } = /^(content-box|fill-box)$/.test(style["transform-box"]) ? box.content : box
  const resolve = (value: string, size: number) => length(value, size, style, viewport, NaN)
  function pair([a, b = "0", c = "0"]: string[]): Offset | undefined {
    const x = resolve(a, width)
    const y = resolve(b, height)
    if (Number.isFinite(x) && Number.isFinite(y) && resolve(c, 0) === 0) return { x, y }
    return undefined
  }
  const base = individual && individual !== "none" ? pair(list.space(individual)) : undefined
  if (!functions || functions === "none") return base
  let x = base?.x ?? 0,
    y = base?.y ?? 0
  for (const part of list.space(functions)) {
    const match = /^translate(x|y|z|3d)?\((.*)\)$/i.exec(part)
    if (!match) return base
    const args = list.comma(match[2])
    const axis = match[1]?.toLowerCase()
    if (axis === "y") args.unshift("0")
    if (axis === "z") args.unshift("0", "0")
    const offset = pair(args)
    if (!offset) return base
    x += offset.x
    y += offset.y
  }
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : base
}
