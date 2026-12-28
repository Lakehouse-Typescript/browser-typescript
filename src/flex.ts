import { alignment, auto, clamp, place, sizing, type Item, type ItemLayout } from "./geometry.js"
import type { LayoutTrace } from "./layout-inspect.js"
import { length } from "./style.js"
import type { Box, Viewport } from "./types.js"

interface FlexItem extends Item {
  base: number
  size: number
  min: number
  max: number
  grow: number
  shrink: number
  margin: number
  box?: Box
}

const sum = (items: FlexItem[], f: (i: FlexItem) => number) => items.reduce((n, item) => n + f(item), 0)

// Resolve flex lengths, freezing items as they reach their min/max constraints.
function distribute(items: FlexItem[], available: number, column: boolean) {
  const growing = sum(items, (i) => i.size + i.margin) < available
  let active = items.filter((i) =>
    growing ? i.grow > 0 && i.base <= i.max : i.shrink > 0 && i.base >= i.min,
  )
  let space = available - sum(items, (i) => i.size + i.margin)
  for (const i of active) space += i.size - i.base
  const initial = space
  while (active.length) {
    const factor = (i: FlexItem) =>
      growing ? i.grow : i.shrink * Math.max(0, i.base - (column ? i.edge.vertical : i.edge.horizontal))
    const weight = sum(active, factor)
    if (!weight) break
    const partial = sum(active, (i) => (growing ? i.grow : i.shrink)) * initial
    const free = Math.abs(partial) < Math.abs(space) ? partial : space
    const target = (i: FlexItem) => i.base + (free * factor(i)) / weight
    let violation = 0
    for (const i of active) {
      i.size = clamp(target(i), i.min, i.max)
      violation += i.size - target(i)
    }
    if (Math.abs(violation) < 1e-7) break
    const remaining = active.filter((i) => (i.size - target(i)) * violation <= 0)
    if (remaining.length === active.length) break
    for (const i of active) if ((i.size - target(i)) * violation > 0) space -= i.size - i.base
    active = remaining
  }
}

export function flex(
  parent: Box,
  items: Item[],
  viewport: Viewport,
  layout: ItemLayout,
  trace?: LayoutTrace,
) {
  const { style: s, content: c } = parent
  const column = s["flex-direction"]?.startsWith("column")
  const reverse = s["flex-direction"]?.endsWith("reverse")
  const wrap = !!s["flex-wrap"] && s["flex-wrap"] !== "nowrap"
  const main = column ? c.height : c.width
  const cross = column ? c.width : c.height
  const gap = (axis: string, size: number) => length(s[axis + "-gap"], size || 0, s, viewport)
  const mainGap = gap(column ? "row" : "column", main)
  const crossGap = gap(column ? "column" : "row", cross)
  const lines: FlexItem[][] = [[]]
  let used = 0
  const align = (item: Item) =>
    auto(item.style["align-self"]) ? s["align-items"] || "stretch" : item.style["align-self"]
  const stretch = (i: Item) =>
    /^(normal|stretch)$/.test(align(i)) && auto(i.style[column ? "width" : "height"])
  const naturalWidth = (i: Item) =>
    stretch(i) ? c.width - i.edge.ml - i.edge.mr : Math.min(i.intrinsic(), c.width - i.edge.ml - i.edge.mr)
  for (const item of items) {
    const { style, edge: e } = item
    const axis = column ? "height" : "width"
    const extras = column ? e.vertical : e.horizontal
    const { preferred, min, max } = sizing(style, axis, extras, main, viewport)
    let base =
      !Number.isFinite(main) && style["flex-basis"]?.includes("%")
        ? NaN
        : length(style["flex-basis"], main, style, viewport, NaN)
    if (Number.isFinite(base)) base += style["box-sizing"] === "border-box" ? 0 : extras
    else base = preferred
    let box: Box | undefined
    if (!Number.isFinite(base)) {
      if (column) {
        box = layout(item.element, naturalWidth(item))
        base = box.height
      } else base = item.intrinsic()
    }
    const autoMin = !column && auto(style["min-width"]) && !/^(hidden|scroll|auto)$/.test(style["overflow-x"])
    const low = autoMin
      ? Math.max(min, Math.min(item.intrinsic(true), Number.isFinite(preferred) ? preferred : Infinity, max))
      : min
    const size = clamp(base, low, max),
      margin = column ? e.mt + e.mb : e.ml + e.mr
    let line = lines.at(-1)!
    if (wrap && line.length && used + mainGap + size + margin > main) {
      line = []
      lines.push(line)
      used = 0
    }
    used += size + margin + (line.length ? mainGap : 0)
    line.push({
      ...item,
      base,
      size,
      min: low,
      max,
      grow: Number(style["flex-grow"] ?? 0),
      shrink: Number(style["flex-shrink"] ?? 1),
      margin,
      box,
    })
  }
  const heights = lines.map((line) => {
    if (Number.isFinite(main)) distribute(line, main - mainGap * (line.length - 1), !!column)
    let extent = 0
    for (const i of line) {
      if (!i.box || i.box.height !== i.size)
        i.box = column ? layout(i.element, naturalWidth(i), i.size) : layout(i.element, i.size)
      extent = Math.max(
        extent,
        column ? i.box.width + i.edge.ml + i.edge.mr : i.box.height + i.edge.mt + i.edge.mb,
      )
    }
    return !wrap && Number.isFinite(cross) ? cross : extent
  })
  const total = heights.reduce((a, b) => a + b, 0) + crossGap * (lines.length - 1)
  const free = Number.isFinite(cross) ? cross - total : 0
  const stretchLines = /^(normal|stretch)$/.test(s["align-content"] || "stretch")
    ? Math.max(0, free) / lines.length
    : 0
  const between = alignment(s["align-content"], free, lines.length)
  let offset = between.start,
    naturalHeight = 0
  for (const [index, line] of lines.entries()) {
    const extent = heights[index] + stretchLines
    const occupied = sum(line, (i) => i.size + i.margin) + mainGap * (line.length - 1)
    const span = Number.isFinite(main) ? main : occupied
    const [before, after] = column ? ["top", "bottom"] : ["left", "right"]
    const autoMargin = (i: Item, side: string) => i.style["margin-" + side] === "auto"
    const count = sum(line, (i) => Number(autoMargin(i, before)) + Number(autoMargin(i, after)))
    const unit = count ? Math.max(0, span - occupied) / count : 0
    const positions = alignment(s["justify-content"], span - occupied - unit * count, line.length)
    let cursor = positions.start
    for (const i of line) {
      const e = i.edge
      let box = i.box!
      const space = extent - (column ? e.ml + e.mr : e.mt + e.mb)
      const startAuto = autoMargin(i, column ? "left" : "top"),
        endAuto = autoMargin(i, column ? "right" : "bottom")
      if (stretch(i) && !startAuto && !endAuto && Math.abs(space - (column ? box.width : box.height)) > 0.001)
        box = column ? layout(i.element, space, i.size) : layout(i.element, i.size, space)
      const rest = space - (column ? box.width : box.height)
      const delta =
        startAuto || endAuto
          ? startAuto
            ? Math.max(0, rest) / (endAuto ? 2 : 1)
            : 0
          : alignment(align(i), rest, 1).start
      const a = autoMargin(i, before) ? unit : column ? e.mt : e.ml
      const b = autoMargin(i, after) ? unit : column ? e.mb : e.mr
      const primary = reverse ? span - cursor - b - i.size : cursor + a
      const crossPos =
        s["flex-wrap"] === "wrap-reverse"
          ? (Number.isFinite(cross) ? cross : total) - offset - extent
          : offset
      const secondary = crossPos + (column ? e.ml : e.mt) + delta
      place(box, c.x + (column ? secondary : primary), c.y + (column ? primary : secondary))
      if (trace?.target === i.element)
        trace.flex = {
          axis: column ? "height" : "width",
          line: index + 1,
          base: i.base,
          grow: i.grow,
          shrink: i.shrink,
          min: i.min,
          max: Number.isFinite(i.max) ? i.max : null,
          size: i.size,
        }
      parent.children.push(box)
      cursor += a + i.size + b + mainGap + positions.gap
    }
    naturalHeight = Math.max(naturalHeight, occupied)
    offset += extent + crossGap + between.gap
  }
  return column ? naturalHeight : total
}
