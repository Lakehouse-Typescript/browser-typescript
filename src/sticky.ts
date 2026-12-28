import { project, type TransformResolver } from "./compositor.js"
import { clamp, edges } from "./geometry.js"
import { invalidateHitIndex } from "./hit.js"
import { length } from "./style.js"
import type { Box, Rect, TextRun, Viewport } from "./types.js"

interface Layer {
  dx: number
  dy: number
  changed: boolean
  move: ((dx: number, dy: number) => void)[]
}

interface Scrollport extends Rect {
  layer?: Layer
}

// An auto inset never pushes the box in that direction. If the insets leave
// less room than the box needs, the start edge wins. Keep room for margins
// at the containing block's edges, without moving a box to correct overflow
// that was already present in normal flow.
function axis(
  start: number,
  size: number,
  before: number,
  after: number,
  low: number,
  high: number,
  extent: number,
) {
  const min = Math.min(0, low - start)
  const max = Math.max(0, high - start - size)
  return (scroll: number) =>
    clamp(clamp(start, scroll + before, scroll + extent - after - size) - start, min, max)
}

// Plan only after normal layout and scroll extents are final. Each fragment
// belongs to at most one layer. Reusing its original coordinates avoids drift
// on repeated subpixel scrolls, including inside another sticky element.
export function stickyLayers(root: Box, viewport: Viewport, transformFor?: TransformResolver) {
  const updates: ((x: number, y: number) => boolean)[] = []
  const indexed: Box[] = []
  const fixedPort = { x: 0, y: 0, ...viewport }
  function visit(
    node: Box | TextRun,
    parent: Box,
    block: Rect,
    layer?: Layer,
    port?: Scrollport,
    tx = 0,
    ty = 0,
  ): boolean {
    const { x, y, style } = node
    if (node.kind === "box") {
      if (style.position === "fixed" && !node.fixedToAncestor) {
        layer = undefined
        port = fixedPort
        tx = ty = 0
      }
      // Without the compositor, simple CSS translations are already baked
      // into layout coordinates. Sticky constraints precede those transforms.
      if (!transformFor && node.translation) {
        tx += node.translation.x
        ty += node.translation.y
      }
      if (style.position === "sticky" && node !== root) {
        const { width, height } = port ?? viewport
        const inset = (key: string, basis: number) => length(style[key], basis, style, viewport, -Infinity)
        const left = inset("left", width),
          right = inset("right", width)
        const top = inset("top", height),
          bottom = inset("bottom", height)
        if ([left, right, top, bottom].some(Number.isFinite)) {
          const { ml, mr, mt, mb } = edges(style, block.width, viewport)
          const horizontal = axis(
            x - tx,
            node.width,
            left,
            right,
            block.x + ml,
            block.x + block.width - mr,
            width,
          )
          const vertical = axis(
            y - ty,
            node.height,
            top,
            bottom,
            block.y + mt,
            block.y + block.height - mb,
            height,
          )
          const outer = layer
          const current: Layer = { dx: 0, dy: 0, changed: false, move: [] }
          const container = port
          updates.push((scrollX, scrollY) => {
            const px = outer?.dx ?? 0,
              py = outer?.dy ?? 0
            // The scrollport may itself move with an outer sticky layer.
            const originX = container ? container.x + (container.layer?.dx ?? 0) : scrollX
            const originY = container ? container.y + (container.layer?.dy ?? 0) : scrollY
            const dx = px + horizontal(originX - px)
            const dy = py + vertical(originY - py)
            current.changed = dx !== current.dx || dy !== current.dy || !!(transformFor && outer?.changed)
            if (!current.changed) return false
            current.dx = dx
            current.dy = dy
            for (const move of current.move) move(dx, dy)
            return true
          })
          layer = current
        }
      }
    }
    if (layer) {
      const cx = node.kind === "box" ? node.content.x : 0
      const cy = node.kind === "box" ? node.content.y : 0
      layer.move.push((dx, dy) => {
        node.x = x + dx
        node.y = y + dy
        if (node.kind === "box") {
          node.content.x = cx + dx
          node.content.y = cy + dy
          if (node.transform && transformFor) node.transform = transformFor(node, viewport)
        }
        if (node.world) project(node, parent.world)
      })
    }
    if (node.kind === "text") return !!layer
    const c = node.content
    const content = tx || ty ? { ...c, x: c.x - tx, y: c.y - ty } : c
    if (style.display !== "inline" && style.display !== "table-row") block = content
    // Overflow on the root (or propagated from body) belongs to the viewport.
    // Other scroll containers keep their own origin when the window scrolls.
    const propagated =
      parent === root &&
      node.element.localName === "body" &&
      root.style["overflow-x"] === "visible" &&
      root.style["overflow-y"] === "visible"
    if (node !== root && !propagated && /^(auto|hidden|scroll)$/.test(style["overflow-y"]))
      port = { ...content, layer }
    let moving = !!layer
    for (const child of node.children) if (visit(child, node, block, layer, port, tx, ty)) moving = true
    // A stacking context can gain painted siblings from deeper in the layout tree.
    if (moving && node.children.length) indexed.push(node)
    return moving
  }
  visit(root, root, root.content)
  if (!updates.length) return
  return (x: number, y: number) => {
    let changed = false
    for (const update of updates) if (update(x, y)) changed = true
    if (changed) for (const box of indexed) invalidateHitIndex(box)
  }
}
