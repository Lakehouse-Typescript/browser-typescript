import { positioned } from "./geometry.js"
import type { Box, TextRun } from "./types.js"

export function clips(box: Box, axis: "x" | "y") {
  const value = (axis === "x" ? box.style["overflow-x"] : box.style["overflow-y"]) || box.style.overflow
  return value === "auto" || value === "hidden" || value === "scroll" || value === "clip"
}

export function paintOpacity(style: Box["style"]) {
  const value = style.opacity?.endsWith("%") ? parseFloat(style.opacity) / 100 : Number(style.opacity ?? 1)
  return value < 1 ? Math.max(0, value) : 1
}

export function paintOrder(box: Box): readonly (Box | TextRun)[] {
  return box.paintChildren ?? (box.children.length ? stack(box) : box.children)
}

// Layout appends absolute and fixed boxes after normal flow. Merge the two
// sequences for equal stack levels, preserving the order of in-flow items.
function treeOrder(box: Box, flexOrGrid: boolean) {
  const children = box.children
  if (children.length < 2) return children
  let split = children.length
  while (split) {
    const child = children[split - 1]
    if (child.kind !== "box" || !positioned(child.style)) break
    split--
  }
  if (!split || split === children.length) return children

  const order = new Map<Node, number>()
  for (let node = box.element.firstChild; node; node = node.nextSibling) order.set(node, order.size)
  function rank(child: Box | TextRun) {
    let node = child.element
    while (node !== box.element && node.parentElement && node.parentElement !== box.element)
      node = node.parentElement
    return order.get(node) ?? -1
  }
  const merged: (Box | TextRun)[] = []
  let next = split
  for (let i = 0; i < split; i++) {
    const child = children[i]
    // An out-of-flow child participates at order zero, even with its own order declaration.
    const group = flexOrGrid ? Number(child.style.order || 0) : 0
    while (next < children.length && (group > 0 || (group === 0 && rank(children[next]) < rank(child))))
      merged.push(children[next++])
    merged.push(child)
  }
  while (next < children.length) merged.push(children[next++])
  return merged
}

// Only positioned boxes and stacking contexts leave their normal-flow parent.
// Their layout coordinates, containing blocks and sticky movement stay intact.
// Reflow replaces all boxes, so the plan is shared until the next layout.
function stack(root: Box) {
  const layers: { box: Box; level: number }[] = []
  const parents: Box[] = []
  function collect(parent: Box, inherited?: Box[], containing?: Box[]) {
    const flexOrGrid = /(?:flex|grid)$/.test(parent.style.display)
    let flow: (Box | TextRun)[] | undefined
    let path: Box[] | undefined
    // The context root applies its own clip when drawn. A positioned child
    // skips clips between itself and its containing block.
    if (parent !== root && (clips(parent, "x") || clips(parent, "y")))
      inherited = inherited ? [...inherited, parent] : [parent]
    if (parent.style.position !== "static") containing = inherited
    const children = treeOrder(parent, flexOrGrid)
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (child.kind === "text") {
        flow?.push(child)
        continue
      }
      const { style } = child
      const placed = !!style.position && style.position !== "static"
      const z = placed || flexOrGrid ? Number(style["z-index"]) : NaN
      const context =
        Number.isInteger(z) ||
        style.position === "fixed" ||
        style.position === "sticky" ||
        child.transform ||
        child.translation ||
        child.filter ||
        style.isolation === "isolate" ||
        paintOpacity(style) < 1
      const mask =
        style.position === "fixed" ? undefined : style.position === "absolute" ? containing : inherited
      if (context || placed) {
        flow ??= children.slice(0, i)
        layers.push({ box: child, level: Number.isInteger(z) ? z : 0 })
        if (parents.length) {
          path ??= parents.slice()
          child.paintAncestors = path
          if (mask) child.paintClips = mask
        }
      } else flow?.push(child)
      // A new context can resolve its internal order lazily when visited.
      if (!context && child.children.length) {
        parents.push(child)
        collect(child, mask, containing)
        parents.pop()
      }
    }
    parent.paintChildren = flow ?? parent.children
    return parent.paintChildren
  }
  const flow = collect(root)
  if (!layers.length) return flow
  // CSS painting order: context background, negative levels, normal flow,
  // auto/zero and positive levels. Stable sorting preserves tree order on ties.
  layers.sort((a, b) => a.level - b.level)
  const ordered: (Box | TextRun)[] = []
  let i = 0
  while (i < layers.length && layers[i].level < 0) ordered.push(layers[i++].box)
  for (const child of flow) ordered.push(child)
  while (i < layers.length) ordered.push(layers[i++].box)
  root.paintChildren = ordered
  return ordered
}
