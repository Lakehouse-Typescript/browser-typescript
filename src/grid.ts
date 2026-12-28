import { list } from "postcss"
import { alignment, auto, edges, place, type Item, type ItemLayout } from "./geometry.js"
import type { LayoutTrace } from "./layout-inspect.js"
import { length, type Style } from "./style.js"
import type { Box, Viewport } from "./types.js"

function tracks(
  template: string,
  width: number,
  gap: number,
  style: Style,
  viewport: Viewport,
  count: number,
) {
  if (!template || template === "none") return []
  const result: string[] = []
  for (const part of list.space(template)) {
    const match = /^repeat\((\d+|auto-fit|auto-fill)\s*,\s*(.+)\)$/.exec(part)
    if (!match) result.push(part)
    else {
      const pattern = list.space(match[2])
      const min = length(pattern[0]?.replace(/^minmax\(([^,]*),.*\)$/, "$1"), width, style, viewport, 1)
      const fit = Math.floor((width + gap) / Math.max(1, min + gap))
      const times =
        match[1] === "auto-fit" ? Math.min(fit, count) : match[1] === "auto-fill" ? fit : Number(match[1])
      for (let n = 0; n < Math.max(1, times) && result.length < 1024; n++)
        result.push(...pattern.slice(0, 1024))
    }
    if (result.length >= 1024) break
  }
  return result.slice(0, 1024)
}

function trackSizes(
  parts: string[],
  space: number,
  gap: number,
  style: Style,
  viewport: Viewport,
  natural: number[],
) {
  const weights: number[] = []
  let free = space - gap * (parts.length - 1)
  const sizes = parts.map((part, i) => {
    const range = /^minmax\(([^,]+),\s*(.+)\)$/.exec(part)
    const upper = range?.[2] ?? part
    const min = range ? length(range[1], space, style, viewport) : 0
    const fr = upper.endsWith("fr") ? parseFloat(upper) : 0
    weights[i] = fr
    const initial =
      fr && Number.isFinite(space)
        ? min
        : Math.max(min, length(upper, space, style, viewport, natural[i] ?? 0))
    if (!fr) free -= initial
    return initial
  })
  if (!Number.isFinite(space)) return sizes
  let weight = weights.reduce((a, b) => a + b, 0)
  if (weight === 0) {
    const n = parts.filter((p) => p === "auto").length
    return sizes.map((v, i) => v + (parts[i] === "auto" ? Math.max(0, free) / n : 0))
  }
  // A track clamped to its minimum leaves less room for the other fractions.
  for (let n = 0; n < parts.length; n++) {
    const fr = free / Math.max(1, weight)
    const i = weights.findIndex((w, j) => w > 0 && w * fr < sizes[j])
    if (i < 0) break
    free -= sizes[i]
    weight -= weights[i]
    weights[i] = 0
  }
  return sizes.map((v, i) => (weights[i] ? Math.max(v, (weights[i] * free) / Math.max(1, weight)) : v))
}

export function grid(
  parent: Box,
  items: Item[],
  viewport: Viewport,
  layout: ItemLayout,
  trace?: LayoutTrace,
) {
  const { style: s, content: c } = parent
  const gx = length(s["column-gap"], c.width, s, viewport),
    gy = length(s["row-gap"], c.height || 0, s, viewport)
  const columns = tracks(s["grid-template-columns"], c.width, gx, s, viewport, items.length)
  if (!columns.length) columns.push("1fr")
  const rows = tracks(s["grid-template-rows"], c.height, gy, s, viewport, items.length)
  const n = columns.length
  let cursor = 0
  const natural = columns.map(() => 0)
  const occupied = new Set<number>()
  function axis(style: Style, name: string, count: number) {
    const first = style[name + "-start"],
      last = style[name + "-end"]
    const line = (value: string) => (Number(value) < 0 ? count + 1 + Number(value) : Number(value) - 1)
    const spanSpec = /span\s+(\d+)/.exec(first + " " + last)
    let start = line(first)
    const end = line(last)
    const span = Math.min(
      1024,
      Math.max(1, spanSpec ? Number(spanSpec[1]) : Number.isFinite(start + end) ? end - start : 1),
    )
    if (!Number.isFinite(start) && Number.isFinite(end)) start = end - span
    return { start: Number.isFinite(start) ? Math.max(0, Math.min(start, 4095)) : undefined, span }
  }
  const placed = items.map((item) => {
    const col = axis(item.style, "grid-column", n)
    const row = axis(item.style, "grid-row", rows.length)
    return {
      item,
      col: col.start ?? 0,
      row: row.start ?? 0,
      span: Math.min(n, col.span),
      rowSpan: row.span,
      lockedX: col.start != null,
      lockedY: row.start != null,
    }
  })
  // Reserve explicitly placed areas first so auto-positioned items flow around them.
  let work = 0
  for (const area of [...placed].sort(
    (a, b) =>
      Number(b.lockedY) - Number(a.lockedY) ||
      Number(b.lockedX && b.lockedY) - Number(a.lockedX && a.lockedY),
  )) {
    const { item, span, rowSpan, lockedX, lockedY } = area
    let at = lockedY ? area.row * n : cursor
    if (lockedX) {
      const col = Math.min(n - span, area.col)
      if (!lockedY && at % n > col) at += n
      at += col - (at % n)
    }
    const free = (at: number) => {
      for (let dy = 0; dy < rowSpan; dy++)
        for (let dx = 0; dx < span; dx++) {
          if (++work > 2000000) throw new RangeError("Grid exceeds the placement budget")
          if (occupied.has(at + dy * n + dx)) return false
        }
      return true
    }
    if (!lockedX || !lockedY) {
      while ((at % n) + span > n || !free(at)) {
        at += lockedX ? n : 1
        if (lockedY && Math.floor(at / n) > area.row) {
          at = area.row * n
          break
        }
      }
    }
    area.col = at % n
    area.row = Math.floor(at / n)
    for (let dy = 0; dy < rowSpan; dy++)
      for (let dx = 0; dx < span; dx++) {
        if (++work > 2000000) throw new RangeError("Grid exceeds the placement budget")
        occupied.add(at + dy * n + dx)
      }
    if (!lockedY) cursor = at + span
    if (span === 1 && columns[area.col] === "auto")
      natural[area.col] = Math.max(natural[area.col], item.intrinsic() + item.edge.ml + item.edge.mr)
  }
  const widths = trackSizes(columns, c.width, gx, s, viewport, natural)
  const heights: number[] = []
  const boxes = placed.map(({ item, col, row, span, rowSpan }) => {
    const { style } = item
    const areaWidth = widths.slice(col, col + span).reduce((a, b) => a + b, 0) + gx * (span - 1)
    const e = edges(style, areaWidth, viewport)
    const width = areaWidth - e.ml - e.mr
    const justify = auto(style["justify-self"]) ? s["justify-items"] : style["justify-self"]
    const stretch = !justify || /^(stretch|normal)$/.test(justify)
    const taken = auto(style.width) ? (stretch ? width : Math.min(width, item.intrinsic())) : undefined
    const box = layout(item.element, taken, undefined, { width: areaWidth, height: NaN })
    for (let i = row; i < row + rowSpan; i++)
      heights[i] = Math.max(heights[i] || 0, (box.height + e.mt + e.mb - gy * (rowSpan - 1)) / rowSpan)
    while (rows.length < row + rowSpan) rows.push(s["grid-auto-rows"] || "auto")
    const x =
      c.x +
      widths.slice(0, col).reduce((a, b) => a + b, 0) +
      gx * col +
      e.ml +
      alignment(justify, width - box.width, 1).start
    return { item, box, row, col, span, x, rowSpan, areaWidth, e }
  })
  const sizes = trackSizes(rows, c.height, gy, s, viewport, heights)
  let y = c.y
  const offsets = sizes.map((size) => {
    const start = y
    y += size + gy
    return start
  })
  for (const { item, box, row, col, span, x, rowSpan, areaWidth, e } of boxes) {
    const { style } = item
    const align = auto(style["align-self"]) ? s["align-items"] : style["align-self"]
    const areaHeight = sizes.slice(row, row + rowSpan).reduce((a, b) => a + b, 0) + gy * (rowSpan - 1)
    const available = areaHeight - e.mt - e.mb
    const stretch = (!align || /^(stretch|normal)$/.test(align)) && auto(style.height)
    const initialWidth = trace?.width
    const final =
      (stretch && box.height !== available) || style.height?.includes("%")
        ? layout(item.element, box.width, stretch ? available : undefined, {
            width: areaWidth,
            height: areaHeight,
          })
        : box
    place(final, x, offsets[row] + e.mt + alignment(align, available - final.height, 1).start)
    if (trace?.target === item.element) {
      // The second pass reuses the already-clamped width to resolve height.
      trace.width = initialWidth
      trace.grid = { column: col + 1, row: row + 1, columnSpan: span, rowSpan }
      trace.gridArea = {
        x: widths.slice(0, col).reduce((a, b) => a + b, 0) + gx * col,
        y: offsets[row] - c.y,
        width: areaWidth,
        height: areaHeight,
      }
    }
    parent.children.push(final)
  }
  return Math.max(0, y - c.y - gy)
}
