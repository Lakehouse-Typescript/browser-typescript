import { visualBox } from "./compositor.js"
import { inline, isReplaced, lineHeight, move, positioned } from "./geometry.js"
import { peer } from "./peers.js"
import { length, type Style } from "./style.js"
import { copyTextProfile } from "./text-layout.js"
import type { Box, TextRun, Viewport } from "./types.js"

type Child = Box | TextRun
interface Range {
  start: number
  end: number
}
interface FlowBox extends Range {
  style?: Style
  atomic?: boolean
  lines?: Range[]
  children?: FlowBox[]
}
export interface PageRange extends Range {
  blank?: boolean
}
interface Column extends Range {
  x: number
}
interface Options {
  width: number
  count?: number
  gap: number
  columnWidth?: number
  direction: string
  height?: number
  fill: string
  extent?: number
  maxFragments: number
}
interface Library {
  planPages(
    blocks: FlowBox[],
    options: { height: number; extent: number; direction: string; maxFragments: number },
  ): PageRange[]
  columnGeometry(options: Options): { width: number; count: number; gap: number }
  planColumns(blocks: FlowBox[], options: Options): { fragments: Column[]; height: number; width: number }
}
interface Rule {
  x: number
  y: number
  height: number
}
const rules = new WeakMap<Box, Rule[]>()
export const columnRules = (box: Box) => rules.get(box)
const epsilon = 1e-6

// Lines are measured in the same unbroken coordinates as their parent boxes.
// Inline wrappers use the font box, so recover line leading from their runs.
function lineRange(child: Child, top: number, projected: boolean): Range {
  if (child.line && !(projected && child.world)) {
    const start = child.y + child.line.offset - top
    return { start, end: start + child.line.height }
  }
  let leaf = child
  while (leaf.kind === "box" && leaf.style.display === "inline" && leaf.children.length)
    leaf = leaf.children[0]
  const rect = projected ? visualBox(leaf) : leaf
  const h = leaf.kind === "text" && !leaf.world ? Math.max(rect.height, lineHeight(leaf.style)) : rect.height
  const start = rect.y - top - (h - rect.height) / 2
  return { start, end: start + h }
}

function measure(children: Child[], top: number, projected: boolean): FlowBox[] {
  const blocks: FlowBox[] = []
  let lines: Range[] = []
  function flush() {
    if (!lines.length) return
    blocks.push({ start: lines[0].start, end: lines.at(-1)!.end, lines })
    lines = []
  }
  for (const child of children) {
    const s = child.style
    if (s.display === "none" || (child.kind === "box" && positioned(s))) continue
    if (child.kind === "text" || inline(s)) {
      const range = lineRange(child, top, projected)
      const previous = lines.at(-1)
      if (previous && range.start < previous.start - epsilon && range.end <= previous.start + epsilon) flush()
      if (lines.length && previous && range.start < previous.end - epsilon) {
        previous.start = Math.min(previous.start, range.start)
        previous.end = Math.max(previous.end, range.end)
      } else lines.push(range)
      continue
    }
    flush()
    const rect = projected ? visualBox(child) : child
    const start = rect.y - top
    const atomic = isReplaced(child.element) || s.display === "table-row" || rules.has(child)
    blocks.push({
      start,
      end: start + rect.height,
      style: s,
      atomic,
      children: !atomic && child.children.length ? measure(child.children, top, projected) : undefined,
    })
  }
  flush()
  return blocks
}

function splitStyle(source: Style, first: boolean, last: boolean) {
  const style = { ...source }
  copyTextProfile(source, style)
  for (const edge of ["top", "bottom"]) {
    if (edge === "top" ? first : last) continue
    style["border-" + edge + "-width"] = "0px"
    style["padding-" + edge] = "0px"
    for (const side of ["left", "right"]) style["border-" + edge + "-" + side + "-radius"] = "0px"
  }
  return style
}

// Partition children once. A block spanning two columns gets two real border
// boxes, keeping DOM identity and preserving the logical order of its text.
function distribute(items: Child[], fragments: Column[], top: number, row: number, height: number) {
  function column(y: number) {
    let low = 0,
      high = fragments.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (fragments[mid].start <= y + epsilon) low = mid + 1
      else high = mid
    }
    return Math.max(0, low - 1)
  }
  const result: Child[] = []
  let pieces = 0
  function split(node: Child, append: (index: number, item: Child) => void) {
    const start = node.y - top,
      end = start + node.height
    const first = column(start + (node.line?.offset ?? 0))
    const last = column(end - 2 * epsilon)
    if (
      node.kind === "text" ||
      first >= last ||
      inline(node.style) ||
      isReplaced(node.element) ||
      rules.has(node)
    ) {
      const part = fragments[first]
      move(node, part.x, row - part.start)
      append(first, node)
      return
    }
    pieces += last - first + 1
    if (pieces > 150000) throw new RangeError("Document exceeds the column fragment budget")
    const { children, content, style, x } = node
    const copies: Box[] = []
    for (let index = first; index <= last; index++) {
      const column = fragments[index]
      // A continuing block's background reaches the column edge even when
      // widows or a protected child moved the last line to the next column.
      const a = index === first ? start : column.start,
        b = index === last ? end : Math.max(column.end, column.start + height)
      const dy = row - column.start
      const inner = Math.max(content.y, top + a)
      const box: Box = {
        ...node,
        style: splitStyle(style, index === first, index === last),
        children: [],
        x: x + column.x,
        y: top + a + dy,
        height: b - a,
        content: {
          x: content.x + column.x,
          y: inner + dy,
          width: content.width,
          height: Math.max(0, Math.min(content.y + content.height, top + b) - inner),
        },
        lineExtent: undefined,
      }
      copies.push(box)
    }
    // Keep the first object for layout's deferred positioned descendants.
    copies[0] = Object.assign(node, copies[0])
    for (const [i, part] of copies.entries()) append(first + i, part)
    const add = (index: number, item: Child) => {
      const part = copies[Math.max(0, Math.min(copies.length - 1, index - first))]
      part.children.push(item)
    }
    for (const child of children) split(child, add)
  }
  const append = (_: number, item: Child) => {
    result.push(item)
  }
  for (const child of items) split(child, append)
  return result
}

export interface Fragmentation {
  pages(root: Box, height: number, limit: number): PageRange[]
  columns(
    box: Box,
    nodes: Node[],
    viewport: Viewport,
    flow: (nodes: Node[]) => number,
    styles: Map<Element, Style>,
  ): number | undefined
}

export function createFragmentation(): Fragmentation {
  const planner = peer<Library>("css-fragmentation-typescript")
  return {
    pages(root, height, limit) {
      const children = measure([root], 0, true)
      return planner.planPages(children, {
        height: limit,
        extent: height,
        maxFragments: 1000,
        direction: root.style.direction,
      })
    },
    columns(box, nodes, viewport, flow, styles) {
      const { style: s, content: c } = box
      const count = parseInt(s["column-count"], 10)
      const desired = length(s["column-width"], c.width, s, viewport, NaN)
      if (!(count > 0) && !(desired >= 0)) return undefined
      const gap = Math.max(0, length(s["column-gap"], c.width, s, viewport, parseFloat(s["font-size"])))
      const width = c.width
      const options: Options = {
        width,
        count: count > 0 ? count : undefined,
        columnWidth: desired >= 0 ? Math.max(1, desired) : undefined,
        gap,
        direction: s.direction,
        fill: s["column-fill"] ?? "balance",
        maxFragments: 4096,
        height: Number.isFinite(c.height) ? Math.max(1, c.height) : undefined,
      }
      const geometry = planner.columnGeometry(options)
      if (geometry.count > 4096) throw new RangeError("Document exceeds the column count limit")
      const dividers: Rule[] = []
      rules.set(box, dividers)
      const output: Child[] = []
      let row = 0
      function layout(group: Node[], span: boolean) {
        if (!group.length) return
        c.width = span ? width : geometry.width
        box.children = []
        box.lineExtent = undefined
        const extent = flow(group)
        const items = box.children
        if (span || !extent) {
          for (const child of items) {
            move(child, 0, row)
            output.push(child)
          }
          row += extent
          return
        }
        const blocks = measure(items, c.y, false)
        const { fragments, height } = planner.planColumns(
          [{ start: 0, end: extent, style: { orphans: s.orphans, widows: s.widows }, children: blocks }],
          { ...options, extent },
        )
        if (fragments.length) {
          for (const item of distribute(items, fragments, c.y, row, height)) output.push(item)
          for (let i = 1; i < fragments.length; i++)
            dividers.push({ x: Math.max(fragments[i - 1].x, fragments[i].x) - gap / 2, y: row, height })
        }
        row += height
      }
      let start = 0
      try {
        for (const [i, node] of nodes.entries()) {
          if (node.nodeType !== 1) continue
          const style = styles.get(node as Element)
          if (style?.["column-span"] !== "all" || positioned(style) || inline(style)) continue
          layout(nodes.slice(start, i), false)
          layout([node], true)
          start = i + 1
        }
        layout(nodes.slice(start), false)
      } finally {
        c.width = width
        box.children = output
        box.lineExtent = undefined
      }
      return row
    },
  }
}
