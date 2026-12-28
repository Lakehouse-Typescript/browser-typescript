import { mapped } from "./compositor.js"
import { bounds } from "./geometry.js"
import { clips, paintOpacity, paintOrder } from "./stacking.js"
import type { Inspection } from "./inspect-types.js"
import { describeElement } from "./layout-inspect.js"
import { paddingFrame } from "./paint-box.js"
import { canvasBackground } from "./paint.js"
import type { Box, Rect } from "./types.js"
import type { View } from "./view.js"

type Clip = Inspection["paint"]["clips"][number]

function translate({ x, y, width, height }: Rect, dx: number, dy: number): Rect {
  return { x: x + dx, y: y + dy, width, height }
}

function intersection(rect: Rect, clips: Clip[], view: View): Rect | null {
  let x = Math.max(0, rect.x),
    y = Math.max(0, rect.y),
    right = Math.min(view.viewport.width, rect.x + rect.width),
    bottom = Math.min(view.viewport.height, rect.y + rect.height)
  for (const clip of clips) {
    if (clip.x) {
      x = Math.max(x, clip.rect.x)
      right = Math.min(right, clip.rect.x + clip.rect.width)
    }
    if (clip.y) {
      y = Math.max(y, clip.rect.y)
      bottom = Math.min(bottom, clip.rect.y + clip.rect.height)
    }
  }
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

export function inspectPaint(
  view: View,
  element: Element,
): Pick<Inspection, "paint" | "fragments"> & { parents: Box[] } {
  const { root, fixed, boxes, styles } = view.current
  const style = styles.get(element)!
  const count = boxes.get(element)?.length ?? 0
  const fragments: Inspection["fragments"] = []
  const visible: Rect[] = []
  const paint: Inspection["paint"] = {
    order: null,
    path: null,
    zIndex: style["z-index"] ?? "auto",
    fixed: fixed.has(element),
    canvasBackground: canvasBackground(root)?.element === element,
    visibility: style.visibility,
    opacity: paintOpacity(style),
    effectiveOpacity: 0,
    clips: [],
    childClip: null,
    visibleRect: null,
  }
  function client(box: Box, rect: Rect) {
    const projected = mapped(box, rect)
    return fixed.has(box.element) ? translate(projected, 0, 0) : translate(projected, -view.x, -view.y)
  }
  function childClip(box: Box): Clip | null {
    const { element } = box
    const control = /^(input|select|textarea)$/.test(element.localName)
    const x = control || clips(box, "x"),
      y = control || clips(box, "y")
    if (!x && !y) return null
    const frame = paddingFrame(box, view.viewport)
    const rect = client(box, frame)
    if (element.localName === "select" && !(element as HTMLSelectElement).multiple)
      rect.width = Math.max(0, rect.width - 18)
    const rounded = x && y && frame.radii.some((r) => r.x > 0 && r.y > 0)
    return { element: describeElement(element), x, y, rect, rounded }
  }

  // Count every node in the same traversal as paint(), independent of viewport
  // culling. Scrolling changes clipping and client rectangles, never tree order.
  const ancestors: Box[] = []
  const effects: Box[] = []
  const path: number[] = []
  let parents: Box[] = []
  let order = 0
  function visit(box: Box) {
    if (box.element === element) {
      const clipList: Clip[] = []
      let effectiveOpacity = paint.opacity
      for (const ancestor of effects) {
        effectiveOpacity *= paintOpacity(ancestor.style)
        const clip = childClip(ancestor)
        if (clip) clipList.push(clip)
      }
      if (!fragments.length) {
        parents = ancestors.slice()
        paint.order = order
        paint.path = path.slice()
        paint.clips = clipList
        paint.childClip = childClip(box)
        paint.effectiveOpacity = effectiveOpacity
      }
      const clientRect = client(box, box)
      const visibleRect =
        effectiveOpacity > 0 && style.visibility === "visible"
          ? intersection(clientRect, clipList, view)
          : null
      if (visibleRect) visible.push(visibleRect)
      const dx = paint.fixed ? view.x : 0,
        dy = paint.fixed ? view.y : 0
      fragments.push({
        rect: translate(mapped(box, box), dx, dy),
        content: translate(mapped(box, box.content), dx, dy),
        clientRect,
        visibleRect,
        order,
        path: path.slice(),
      })
    }
    order++
    if (!box.children.length || fragments.length === count) return
    ancestors.push(box)
    effects.push(box)
    const children = paintOrder(box)
    for (let i = 0; i < children.length && fragments.length < count; i++) {
      const child = children[i]
      if (child.kind === "text") order++
      else {
        path.push(i)
        const depth = ancestors.length,
          clipDepth = effects.length
        if (child.paintAncestors) ancestors.push(...child.paintAncestors)
        if (child.paintClips) effects.push(...child.paintClips)
        visit(child)
        ancestors.length = depth
        effects.length = clipDepth
        path.pop()
      }
    }
    ancestors.pop()
    effects.pop()
  }
  if (count) visit(root)
  paint.visibleRect = bounds(visible)
  return { paint, fragments, parents }
}
