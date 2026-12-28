import { visualBox } from "./compositor.js"
import { insideFrame } from "./paint-box.js"
import { paintOrder } from "./stacking.js"
import type { Box, Rect, TextRun, Viewport } from "./types.js"

function contains(rect: Rect, x: number, y: number) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}

interface Extent {
  left: number
  top: number
  right: number
  bottom: number
}

function includes(area: Extent, x: number, y: number) {
  return x >= area.left && x < area.right && y >= area.top && y < area.bottom
}

// Index large sibling lists lazily in paint order. Include overflow descendants,
// since a box can be hit well beyond its parent's border. Layout boxes are
// replaced on reflow and the index never retains a discarded document.
const groupSize = 32
const groups = new WeakMap<Box, Extent[]>()
export function invalidateHitIndex(box: Box) {
  groups.delete(box)
}
function index(box: Box, children: readonly (Box | TextRun)[]) {
  const cached = groups.get(box)
  if (cached) return cached
  const ranges: Extent[] = []
  function extend(area: Extent, node: Box | TextRun) {
    const rect = visualBox(node)
    area.left = Math.min(area.left, rect.x)
    area.top = Math.min(area.top, rect.y)
    area.right = Math.max(area.right, rect.x + rect.width)
    area.bottom = Math.max(area.bottom, rect.y + rect.height)
    if (node.kind === "box") for (const child of paintOrder(node)) extend(area, child)
  }
  for (let i = 0; i < children.length; i += groupSize) {
    const area = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
    for (let j = i; j < Math.min(i + groupSize, children.length); j++) extend(area, children[j])
    ranges.push(area)
  }
  groups.set(box, ranges)
  return ranges
}

export function hitTest(
  root: Box,
  fixed: Set<Element>,
  viewport: Viewport,
  x: number,
  y: number,
  scrollX: number,
  scrollY: number,
  stack?: Set<Element>,
) {
  const docX = x + scrollX,
    docY = y + scrollY
  function visit(box: Box, parentX: number, parentY: number): Element | null {
    if (box.style.display === "none") return null
    const anchored = fixed.size > 0 && fixed.has(box.element)
    if (box.inverse === null) return null
    let px = anchored ? x : docX,
      py = anchored ? y : docY
    if (box.inverse) ({ x: px, y: py } = box.inverse.mapPoint(px, py))
    const outsideX = px < box.x || px >= box.x + box.width
    const outsideY = py < box.y || py >= box.y + box.height
    const children = paintOrder(box)
    if (!children.length && (outsideX || outsideY)) return null
    // Skipped ancestors are in the parent context's coordinate space, before
    // this box's own fixed positioning or transform.
    if (box.paintClips) {
      for (const ancestor of box.paintClips)
        if (!insideFrame(ancestor, viewport, parentX, parentY, true)) return null
    }
    if (children.length && insideFrame(box, viewport, px, py, true)) {
      const ranges = children.length > groupSize ? index(box, children) : undefined
      for (let i = children.length - 1; i >= 0;) {
        const start = ranges ? i - (i % groupSize) : 0
        // The same group may contain both fixed and scrolling descendants.
        const area = ranges?.[start / groupSize]
        if (area && !includes(area, docX, docY) && (!fixed.size || !includes(area, x, y))) {
          i = start - 1
          continue
        }
        while (i >= start) {
          const child = children[i--]
          if (child.kind === "box") {
            const found = visit(child, px, py)
            if (found) return found
          } else if (
            // Only a single-target hit can resolve to a text run's owner
            // without a box of its own, for example display:contents.
            !stack &&
            contains(child, px, py) &&
            child.style.visibility === "visible" &&
            child.style["pointer-events"] !== "none"
          )
            return child.element
        }
      }
    }
    if (
      !outsideX &&
      !outsideY &&
      // Rows group the cells. The table itself handles gaps between them.
      box.style.display !== "table-row" &&
      insideFrame(box, viewport, px, py) &&
      box.style.visibility === "visible" &&
      box.style["pointer-events"] !== "none"
    ) {
      if (!stack) return box.element
      stack.add(box.element)
    }
    return null
  }
  return visit(root, docX, docY)
}
