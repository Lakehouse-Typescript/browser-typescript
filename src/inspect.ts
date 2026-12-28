import { inspectCascade } from "./css-inspect.js"
import { inline, isReplaced, positioned } from "./geometry.js"
import type { Inspection, InspectOptions } from "./inspect-types.js"
import { Layout } from "./layout.js"
import { describeElement, LayoutTrace } from "./layout-inspect.js"
import { inspectPaint } from "./paint-inspect.js"
import { length, type Style } from "./style.js"
import type { Box } from "./types.js"
import type { View } from "./view.js"

export type { Inspection, InspectOptions, SizeTrace } from "./inspect-types.js"

type LayoutInfo = Inspection["layout"]

function context(element: Element, style: Style): LayoutInfo["formattingContext"] {
  if (isReplaced(element)) return "replaced"
  if (style.display.endsWith("flex")) return "flex"
  if (style.display.endsWith("grid")) return "grid"
  if (style.display.startsWith("table")) return "table"
  return style.display === "inline" ? "inline" : "block"
}

function participation(style: Style, parent?: Box): LayoutInfo["participation"] {
  if (!parent) return "root"
  if (positioned(style)) return "out-of-flow"
  const display = parent.style.display
  if (display.endsWith("flex")) return "flex-item"
  if (display.endsWith("grid")) return "grid-item"
  if (display === "table" || display === "table-row") return "table"
  return inline(style) ? "inline" : "block"
}

function containingBlock(
  view: View,
  style: Style,
  parents: Box[],
  trace: LayoutTrace,
): LayoutInfo["containingBlock"] {
  const parent = parents.findLast((box) => {
    if (style.position === "fixed")
      return !!box.transform || !!box.translation || !!(box.filter && box.element.parentElement)
    if (style.position === "absolute")
      return (
        !!box.transform ||
        !!box.translation ||
        !!(box.filter && box.element.parentElement) ||
        box.style.position !== "static"
      )
    return box.style.display !== "inline" && box.style.display !== "table-row"
  })
  if (!parent) {
    const fixed = style.position === "fixed"
    return {
      type: "viewport",
      element: null,
      rect: { x: fixed ? view.x : 0, y: fixed ? view.y : 0, ...view.viewport },
    }
  }
  const fixed = view.current.fixed.has(parent.element)
  const element = describeElement(parent.element)
  const dx = fixed ? view.x : 0,
    dy = fixed ? view.y : 0
  if (positioned(style)) {
    const border = (side: string) =>
      length(parent.style["border-" + side + "-width"], parent.width, parent.style, view.viewport)
    const left = border("left"),
      top = border("top")
    return {
      type: "padding-box",
      element,
      rect: {
        x: parent.x + dx + left,
        y: parent.y + dy + top,
        width: parent.width - left - border("right"),
        height: parent.height - top - border("bottom"),
      },
    }
  }
  const area = trace.gridArea
  const rect = { ...parent.content }
  rect.x += dx + (area?.x ?? 0)
  rect.y += dy + (area?.y ?? 0)
  if (area) {
    rect.width = area.width
    rect.height = area.height
  }
  return { type: area ? "grid-area" : "content-box", element, rect }
}

function suppressedBy(view: View, element: Element): LayoutInfo["suppressedBy"] {
  const { styles } = view.current
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (styles.get(node)?.display === "none")
      return { element: describeElement(node), reason: "display:none" }
    if (
      node !== element &&
      node.localName === "details" &&
      !node.hasAttribute("open") &&
      !node.querySelector(":scope > summary")?.contains(element)
    )
      return { element: describeElement(node), reason: "closed-details" }
  }
  return {
    element: describeElement(element),
    reason: styles.get(element)?.display === "contents" ? "display:contents" : "no-fragment",
  }
}

function inspectLayout(view: View, element: Element, style: Style, parents: Box[]): LayoutInfo {
  const layout: LayoutInfo = {
    position: style.position,
    display: style.display,
    boxSizing: style["box-sizing"],
    formattingContext: "none",
    participation: "none",
    containingBlock: null,
    width: null,
    height: null,
  }
  const { boxes, styles } = view.current
  const first = boxes.get(element)?.[0]
  if (!first) {
    layout.suppressedBy = suppressedBy(view, element)
    return layout
  }
  layout.formattingContext = context(element, style)
  layout.participation = participation(style, parents.at(-1))
  if (first.transform) {
    const { a, b, c, d, e, f } = first.transform
    layout.transform = { a, b, c, d, e, f }
  }
  if (first.translation) layout.translation = { ...first.translation }
  const trace = new LayoutTrace(element)
  if (layout.formattingContext !== "inline" && style.display !== "table-row") {
    // Reuse the exact cascade and loaded assets. A private map isolates the
    // temporary anonymous items created for text in flex/grid containers.
    new Layout(
      view.viewport,
      new Map(styles),
      view.assets.images,
      trace,
      view.transformFor,
      view.fragmentation,
      view.filters,
    ).render(view.document.documentElement)
    layout.width = trace.width ?? null
    layout.height = trace.height ?? null
    if (trace.flex) layout.flex = trace.flex
    if (trace.grid) layout.grid = trace.grid
    if (layout.height && first.height !== layout.height.used) {
      // Table cells can stretch to match the tallest cell after sizing.
      layout.height.stretchedFrom = layout.height.used
      layout.height.used = first.height
      layout.height.content = first.content.height
    }
  }
  layout.containingBlock = containingBlock(view, style, parents, trace)
  return layout
}

export function inspect(view: View, element: Element, options?: InspectOptions): Inspection {
  const style = view.current.styles.get(element)
  if (!style) throw new Error("Element is outside the current document")
  const { paint, fragments, parents } = inspectPaint(view, element)
  return {
    element: { tag: element.localName, id: element.id, classes: Array.from(element.classList) },
    style: { ...style },
    cascade: inspectCascade(view, element, options?.properties),
    box: view.rect(element),
    fragments,
    layout: inspectLayout(view, element, style, parents),
    paint,
  }
}
