import type { Fragmentation } from "./fragmentation.js"
import { resolveFilter } from "./filters.js"
import type { TransformResolver } from "./compositor.js"
import { copyTextProfile } from "./text-layout.js"
import { flex } from "./flex.js"
import {
  auto,
  edges,
  inline,
  isReplaced,
  lineHeight,
  move,
  place,
  positioned,
  sizing,
  type Edges,
  type Item,
} from "./geometry.js"
import { grid } from "./grid.js"
import { inlineFlow, transform } from "./inline.js"
import type { SizeTrace } from "./inspect-types.js"
import type { LayoutTrace } from "./layout-inspect.js"
import { translation } from "./layout-translate.js"
import { measure } from "./paint.js"
import { length, type Style } from "./style.js"
import type { Box, ImageAsset, Rect, Viewport } from "./types.js"

interface Margins {
  top: number
  bottom: number
  empty: boolean
}
interface Pending {
  element: Element
  x: number
  y: number
}
function collapse(a: number, b: number) {
  return Math.max(0, a, b) + Math.min(0, a, b)
}
function context(s: Style) {
  return (
    positioned(s) ||
    /flex|grid|inline-block|table|flow-root/.test(s.display) ||
    /^(hidden|auto|scroll)$/.test(s["overflow-x"])
  )
}
function ratio(style: Style) {
  const [w, h = "1"] = style["aspect-ratio"]?.replace("auto", "").split("/") ?? []
  return Number(w) / Number(h)
}

function control(el: Element) {
  if (el.localName === "select") return (el as HTMLSelectElement).selectedOptions[0]?.label ?? ""
  if (el.localName === "img") return el.getAttribute("alt") ?? ""
  if (el.localName === "textarea")
    return (el as HTMLTextAreaElement).value || el.getAttribute("placeholder") || ""
  if (el.localName !== "input") return ""
  const input = el as HTMLInputElement
  switch (input.type) {
    case "checkbox":
    case "radio":
    case "hidden":
      return ""
    case "password":
      return "•".repeat(input.value.length) || input.placeholder
    case "submit":
      return input.value || "Submit"
    case "reset":
      return input.value || "Reset"
    default:
      return input.value || input.placeholder
  }
}

function replaced(el: Element, style: Style, image?: ImageAsset): Viewport {
  if (image) return { width: image.width, height: image.height }
  if (el.localName === "canvas") {
    const { width, height } = el as HTMLCanvasElement
    return { width, height }
  }
  const height = lineHeight(style)
  const label = control(el)
  switch (el.localName) {
    case "select": {
      let width = 0
      for (const option of (el as HTMLSelectElement).options)
        width = Math.max(width, measure(option.label, style))
      return { width: width + 20, height: height + 2 }
    }
    case "textarea":
      return {
        width: measure("0", style) * (el as HTMLTextAreaElement).cols,
        height: height * (el as HTMLTextAreaElement).rows,
      }
    case "input": {
      const input = el as HTMLInputElement
      if (/^(submit|button|reset)$/.test(input.type)) return { width: measure(label, style), height }
      return { width: measure("0", style) * input.size + 2, height }
    }
    case "img":
      return { width: measure(label, style), height: label ? height : 0 }
    default:
      return { width: 300, height: 150 }
  }
}

function nodesFor(el: Element) {
  if (el.localName === "details" && !el.hasAttribute("open")) {
    const summary = el.querySelector(":scope > summary")
    return summary ? [summary] : []
  }
  const nodes: Node[] = []
  for (let node = el.firstChild; node; node = node.nextSibling) nodes.push(node)
  return nodes
}

export class Layout {
  readonly margins = new WeakMap<Box, Margins>()
  readonly pending = new WeakMap<Box, Pending[]>()
  readonly ordinals = new WeakMap<Element, number>()
  readonly intrinsicSizes = new WeakMap<Element, Map<string, number>>()
  readonly viewport: Viewport
  readonly styles: Map<Element, Style>
  readonly images: Map<Element, ImageAsset>
  #count = 0

  constructor(
    viewport: Viewport,
    styles: Map<Element, Style>,
    images: Map<Element, ImageAsset>,
    readonly trace?: LayoutTrace,
    readonly transformFor?: TransformResolver,
    readonly fragmentation?: Fragmentation,
    readonly filters = false,
  ) {
    this.viewport = viewport
    this.styles = styles
    this.images = images
  }

  render(root: Element) {
    const frame = { ...this.viewport, x: 0, y: 0 }
    const box = this.box(root, frame)
    const e = edges(box.style, frame.width, frame)
    place(box, e.ml, e.mt)
    this.position(box, frame, frame)
    return box
  }

  // Resolve out-of-flow descendants only once the size of the containing block is known.
  private position(box: Box, ancestor: Rect, frame: Rect, parent?: Box, fixedBlock?: Rect) {
    const s = box.style
    const len = (name: string, basis: number, fallback = 0) => length(s[name], basis, s, frame, fallback)
    if (s.position === "relative") {
      const width = parent?.content.width ?? frame.width
      const height = parent?.definiteHeight === false ? NaN : (parent?.content.height ?? frame.height)
      move(box, len("left", width, -len("right", width)), len("top", height, -len("bottom", height)))
    }
    if (this.transformFor) {
      const m = this.transformFor(box, frame)
      if (m) {
        box.transform = m
        if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1) box.translation = { x: m.e, y: m.f }
      }
    } else if (s.translate || s.transform) {
      const offset = translation(box, frame)
      if (offset) {
        box.translation = offset
        move(box, offset.x, offset.y)
      }
    }
    if (this.filters && s.filter && s.filter !== "none") box.filter = resolveFilter(s, frame)
    const establishesBlock = box.transform || box.translation || (box.filter && parent)
    let containing = ancestor
    if (establishesBlock || (s.position && s.position !== "static")) {
      const l = len("border-left-width", box.width),
        t = len("border-top-width", box.width)
      containing = {
        x: box.x + l,
        y: box.y + t,
        width: box.width - l - len("border-right-width", box.width),
        height: box.height - t - len("border-bottom-width", box.width),
      }
      if (establishesBlock) fixedBlock = containing
    }
    for (const pending of this.pending.get(box) ?? []) {
      const { element } = pending
      const style = this.styles.get(element)!
      const cb = style.position === "fixed" ? (fixedBlock ?? frame) : containing
      const offset = (side: string, basis: number) => length(style[side], basis, style, frame, NaN)
      const l = offset("left", cb.width),
        r = offset("right", cb.width),
        t = offset("top", cb.height),
        b = offset("bottom", cb.height)
      const e = edges(style, cb.width, frame)
      const w = auto(style.width) && Number.isFinite(l + r) ? cb.width - l - r - e.ml - e.mr : undefined
      const h = auto(style.height) && Number.isFinite(t + b) ? cb.height - t - b - e.mt - e.mb : undefined
      // Insets reduce room for wrapping, while percentages still resolve against the full containing block.
      const room = cb.width - (Number.isFinite(l) ? l : 0) - (Number.isFinite(r) ? r : 0)
      const child = this.box(element, cb, w, h, room)
      if (style.position === "fixed" && fixedBlock) child.fixedToAncestor = true
      const x = Number.isFinite(l)
        ? cb.x + l + e.ml
        : Number.isFinite(r)
          ? cb.x + cb.width - r - child.width - e.mr
          : box.x + pending.x + e.ml
      const y = Number.isFinite(t)
        ? cb.y + t + e.mt
        : Number.isFinite(b)
          ? cb.y + cb.height - b - child.height - e.mb
          : box.y + pending.y + e.mt
      place(child, x, y)
      box.children.push(child)
    }
    // Inline fragments move with their contents, but the surrounding block
    // supplies the percentage basis for relative offsets inside them.
    const block = s.display === "inline" ? parent : box
    for (const child of box.children)
      if (child.kind === "box") this.position(child, containing, frame, block, fixedBlock)
  }

  private intrinsic(el: Element, available: number, minimum = false): number {
    const key = available + ":" + minimum
    const cache = this.intrinsicSizes.get(el) ?? new Map<string, number>()
    this.intrinsicSizes.set(el, cache)
    if (cache.has(key)) return cache.get(key)!
    const s = this.styles.get(el)!,
      e = edges(s, available, this.viewport)
    const { preferred, limit } = sizing(s, "width", e.horizontal, available, this.viewport)
    let width = 0
    if (Number.isFinite(preferred) && !minimum) width = preferred - e.horizontal
    else if (s.display === "table" && el.localName === "table") {
      const table = this.columns(el as HTMLTableElement, available)
      const widths = minimum ? table.minimum : table.preferred
      width = widths.reduce((a, b) => a + b, 0) + (widths.length + 1) * table.gapX
    } else if (isReplaced(el)) width = replaced(el, s, this.images.get(el)).width
    else {
      let run = 0,
        children = 0
      const row = s.display?.includes("flex") && !s["flex-direction"]?.startsWith("column")
      const nodes = nodesFor(el)
      for (const [index, child] of nodes.entries()) {
        if (child.nodeType === 3) {
          let text = transform(child.nodeValue ?? "", s)
          if (!/^(pre|pre-wrap|break-spaces)$/.test(s["white-space"])) {
            text = text.replace(/[ \t\r\n]+/g, " ")
            if (row || !index) text = text.replace(/^ /, "")
            if (row || index === nodes.length - 1) text = text.replace(/ $/, "")
          }
          if (!text) continue
          if (row) children++
          if (minimum && s["white-space"] !== "nowrap")
            for (const word of text.split(" ")) width = Math.max(width, measure(word, s))
          else run += measure(text, s)
        } else if (child.nodeType === 1) {
          const element = child as Element,
            style = this.styles.get(element)
          if (!style || style.display === "none" || positioned(style)) continue
          // The parent width depends on this contribution. Resolve cyclic
          // margin percentages against zero, preserving fixed terms in calc().
          const edge = edges(style, 0, this.viewport)
          // A sized icon contributes its CSS width to an ancestor's minimum,
          // even when the source bitmap is wider. Keep cyclic percentages intrinsic.
          const fixedMedia = minimum && isReplaced(element) && !style.width?.includes("%")
          const natural = this.intrinsic(element, available, minimum && !fixedMedia) + edge.ml + edge.mr
          if (row || inline(style)) run += natural
          else {
            width = Math.max(width, run, natural)
            run = 0
          }
          children++
        }
      }
      if (row) run += Math.max(0, children - 1) * length(s["column-gap"], available, s, this.viewport)
      width = Math.max(width, run)
    }
    const result = limit(width + e.horizontal)
    if (this.trace?.target === el) this.trace.intrinsicWidths.set(key, width + e.horizontal)
    cache.set(key, result)
    return result
  }

  private box(
    element: Element,
    parent: Viewport,
    width?: number,
    height?: number,
    shrinkWidth?: number,
    item = false,
  ): Box {
    if (++this.#count > 150000) throw new RangeError("Document exceeds the layout budget")
    const s = this.styles.get(element)!
    const e = edges(s, parent.width, this.viewport)
    const horizontal = sizing(s, "width", e.horizontal, parent.width, this.viewport)
    const vertical = sizing(s, "height", e.vertical, parent.height, this.viewport)
    const image = this.images.get(element)
    const natural = isReplaced(element) ? replaced(element, s, image) : undefined
    const aspect =
      ratio(s) ||
      (natural?.height && (image || element.localName === "canvas") ? natural.width / natural.height : 0)
    let w = width ?? horizontal.preferred,
      h = height ?? vertical.preferred
    const trace = this.trace?.target === element ? this.trace : undefined
    const allocation = item ? "allocated" : "insets"
    let widthSource: SizeTrace["source"] = width === undefined ? "specified" : allocation
    let heightSource: SizeTrace["source"] = height === undefined ? "specified" : allocation
    const available = (shrinkWidth ?? parent.width) - e.ml - e.mr
    if (!Number.isFinite(w)) {
      if (aspect > 0 && Number.isFinite(h)) {
        widthSource = "aspect-ratio"
        w = (h - e.vertical) * aspect + e.horizontal
      } else if (natural) {
        widthSource = "intrinsic"
        w = natural.width + e.horizontal
      } else if (s.width === "min-content" || s.width === "max-content") {
        widthSource = s.width
        w = this.intrinsic(element, parent.width, s.width === "min-content")
      } else if (shrinkWidth !== undefined || s.width === "fit-content" || s.display === "table") {
        widthSource = "shrink-to-fit"
        const preferred = this.intrinsic(element, parent.width)
        // An unbreakable label may be wider than its anchor. Only measure the
        // min-content contribution when the preferred width actually overflows.
        w =
          preferred <= available
            ? preferred
            : Math.min(preferred, Math.max(available, this.intrinsic(element, parent.width, true)))
      } else {
        widthSource = "available"
        w = available
      }
    }
    const rawWidth = w
    w = horizontal.limit(w)
    if (!Number.isFinite(h)) {
      if (aspect > 0) {
        heightSource = "aspect-ratio"
        h = (w - e.horizontal) / aspect + e.vertical
      } else if (natural) {
        heightSource = "intrinsic"
        h = natural.height + e.vertical
      }
    }
    const rawHeight = h
    if (Number.isFinite(h)) h = vertical.limit(h)
    const content: Rect = { x: e.left, y: e.top, width: w - e.horizontal, height: h - e.vertical }
    const box: Box = {
      kind: "box",
      x: 0,
      y: 0,
      width: w,
      height: h,
      definiteHeight: Number.isFinite(h),
      content,
      style: s,
      element,
      children: [],
      image,
    }
    const margins = { top: e.mt, bottom: e.mb, empty: false }
    this.margins.set(box, margins)
    if (s.display === "none") {
      box.width = box.height = content.width = content.height = 0
      return box
    }
    if (trace && Number.isFinite(h))
      trace.capture(box, parent, e, horizontal, vertical, rawWidth, rawHeight, widthSource, heightSource)
    if (natural) {
      const text = image ? "" : control(element)
      if (text) {
        const empty =
          (element.localName === "input" || element.localName === "textarea") &&
          !(element as HTMLInputElement).value
        const style = empty && element.hasAttribute("placeholder") ? { ...s, color: "#757575" } : s
        if (style !== s) copyTextProfile(s, style)
        const height = lineHeight(style)
        const lines = text.split("\n")
        for (const [index, value] of lines.entries()) {
          const width = measure(value, style)
          const x = content.x + (style["text-align"] === "center" ? (content.width - width) / 2 : 0)
          const y =
            content.y + (element.localName === "textarea" ? index * height : (content.height - height) / 2)
          box.children.push({ kind: "text", text: value, style, element, x, y, width, height })
        }
      }
      return box
    }
    const nodes = nodesFor(element)
    let pending: Pending[] | undefined
    const absolute = (element: Element, x: number, y: number) => {
      if (!pending) this.pending.set(box, (pending = []))
      pending.push({ element, x, y })
    }
    const children = nodes.filter((node) => {
      if (node.nodeType === 3) return true
      if (node.nodeType !== 1) return false
      const style = this.styles.get(node as Element)
      return (
        !!style &&
        style.display !== "none" &&
        !((node as Element).localName === "input" && (node as HTMLInputElement).type === "hidden")
      )
    })
    let used = 0
    const items: Item[] = []
    const multi = /flex|grid/.test(s.display)
    if (multi) {
      // Text sequences participate as anonymous flex/grid items, with only the
      // parent's inherited properties. They never enter the document or hit map.
      const anonymous = new Set<Element>()
      const normalized: Element[] = []
      let pendingText = ""
      const flushText = () => {
        if (pendingText.trim()) {
          const wrapper = element.ownerDocument.createElement("span")
          wrapper.textContent = pendingText.trim()
          const textStyle: Record<string, string> = { display: "block" }
          for (const key of [
            "color",
            "font-size",
            "font-family",
            "font-weight",
            "font-style",
            "font-kerning",
            "line-height",
            "word-spacing",
            "letter-spacing",
            "text-align",
            "text-transform",
            "text-shadow",
            "white-space",
            "word-break",
            "overflow-wrap",
            "direction",
            "visibility",
            "pointer-events",
          ])
            textStyle[key] = s[key]
          copyTextProfile(s, textStyle)
          this.styles.set(wrapper, textStyle)
          anonymous.add(wrapper)
          normalized.push(wrapper)
        }
        pendingText = ""
      }
      for (const node of children) {
        if (node.nodeType === 3) pendingText += node.nodeValue
        else {
          flushText()
          normalized.push(node as Element)
        }
      }
      flushText()
      for (const el of normalized) {
        const style = this.styles.get(el)!
        if (positioned(style)) {
          absolute(el, content.x, content.y)
          continue
        }
        items.push({
          element: el,
          style,
          edge: edges(style, content.width, this.viewport),
          intrinsic: (min) => this.intrinsic(el, content.width, min),
        })
      }
      items.sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0))
      const layout = (el: Element, w?: number, h?: number, area: Viewport = content) =>
        this.box(el, area, w, h, undefined, true)
      if (s.display.includes("grid")) used = grid(box, items, this.viewport, layout, this.trace)
      else if (items.length) used = flex(box, items, this.viewport, layout, this.trace)
      if (anonymous.size)
        box.children = box.children.flatMap((child) => {
          if (child.kind !== "box" || !anonymous.has(child.element)) return [child]
          for (const run of child.children) run.element = element
          this.styles.delete(child.element)
          return child.children
        })
    } else if (s.display === "table" && element.localName === "table") used = this.table(box)
    else {
      used =
        this.fragmentation?.columns(
          box,
          children,
          this.viewport,
          (nodes) => this.flow(box, nodes, e, margins, true, absolute),
          this.styles,
        ) ?? this.flow(box, children, e, margins, item, absolute)
      if (s.display === "list-item") this.marker(box)
    }
    if (!Number.isFinite(h)) {
      box.height = vertical.limit(used + e.vertical)
      content.height = box.height - e.vertical
      trace?.capture(
        box,
        parent,
        e,
        horizontal,
        vertical,
        rawWidth,
        used + e.vertical,
        widthSource,
        "content",
      )
    }
    if ((element.localName === "button" || multi) && used < content.height) {
      const align = element.localName === "button" ? "center" : s["align-items"]
      if (!items.length && align === "center")
        for (const child of box.children) move(child, 0, (content.height - used) / 2)
    }
    return box
  }

  private flow(
    box: Box,
    nodes: Node[],
    e: Edges,
    margins: Margins,
    item: boolean,
    absolute: (el: Element, x: number, y: number) => void,
  ) {
    const { element, content: c, style: s } = box
    const separate = item || context(s) || !element.parentElement
    const throughTop = !separate && e.top === 0
    const throughBottom =
      !separate && e.bottom === 0 && auto(s.height) && !length(s["min-height"], c.height, s, this.viewport)
    let y = 0,
      previous = 0,
      first = true,
      group: Node[] = []
    const finish = () => {
      if (!group.length) return
      const start = y + previous
      const h = inlineFlow(
        box,
        group,
        start,
        this.viewport,
        this.styles,
        (el) => this.box(el, c, undefined, undefined, c.width),
        absolute,
        !!this.fragmentation,
      )
      if (h || group.some((n) => n.nodeType === 1 && n.nodeName === "BR")) {
        y = start + h
        first = false
        previous = 0
      }
      group = []
    }
    for (const node of nodes) {
      if (node.nodeType === 3) {
        group.push(node)
        continue
      }
      const el = node as Element,
        style = this.styles.get(el)!
      if (positioned(style)) {
        absolute(el, c.x, c.y + y + previous)
        continue
      }
      if (inline(style) || style.display === "contents") {
        group.push(el)
        continue
      }
      finish()
      const child = this.box(el, c)
      const m = this.margins.get(child)!
      const edge = edges(style, c.width, this.viewport)
      const space = Math.max(0, c.width - child.width - edge.ml - edge.mr)
      const x =
        c.x +
        edge.ml +
        (style["margin-left"] === "auto" ? space / (style["margin-right"] === "auto" ? 2 : 1) : 0)
      const gap = collapse(previous, m.top)
      if (first && throughTop) margins.top = collapse(margins.top, gap)
      else if (!m.empty) y += gap
      place(child, x, c.y + y + (m.empty && !(first && throughTop) ? gap : 0))
      box.children.push(child)
      if (m.empty) previous = first && throughTop ? 0 : collapse(gap, m.bottom)
      else {
        first = false
        y += child.height
        previous = m.bottom
      }
    }
    finish()
    if (first && throughTop && throughBottom) {
      margins.empty = true
      margins.top = collapse(margins.top, margins.bottom)
      margins.bottom = margins.top
    }
    if (throughBottom) margins.bottom = collapse(margins.bottom, previous)
    else y += previous
    return Math.max(0, y)
  }

  private ordinal(element: Element) {
    // Only li elements take part in HTML numbering. Other CSS list items
    // use the default ordinal and would miss the sibling cache every time.
    if (element.localName !== "li") {
      return 1
    }
    const list = element.parentElement
    if (list && !this.ordinals.has(element)) {
      const children = Array.from(list.children).filter((child) => child.localName === "li")
      const step = list.hasAttribute("reversed") ? -1 : 1
      let ordinal = list.hasAttribute("start")
        ? (list as HTMLOListElement).start
        : step < 0
          ? children.length
          : 1
      for (const child of children) {
        if (child.hasAttribute("value")) ordinal = (child as HTMLLIElement).value
        this.ordinals.set(child, ordinal)
        ordinal += step
      }
    }
    return this.ordinals.get(element) ?? 1
  }

  private marker(box: Box) {
    const { style, element, content: c } = box
    const type = style["list-style-type"]
    if (type === "none") return
    let text = "•"
    if (type === "decimal") {
      text = this.ordinal(element) + "."
    } else if (type === "circle") {
      text = "◦"
    } else if (type === "square") {
      text = "▪"
    }
    const width = measure(text, style)
    box.children.unshift({
      kind: "text",
      element,
      style,
      text,
      width,
      height: lineHeight(style),
      x: c.x - width - measure(" ", style),
      y: c.y,
    })
  }

  private columns(table: HTMLTableElement, available: number) {
    const style = this.styles.get(table)!
    const spacing = style["border-spacing"]?.split(" ") ?? []
    const gapX =
      style["border-collapse"] === "collapse" ? 0 : length(spacing[0], available, style, this.viewport)
    const gapY =
      style["border-collapse"] === "collapse"
        ? 0
        : length(spacing[1] ?? spacing[0], available, style, this.viewport)
    const rows = Array.from(table.rows).filter(
      (row) =>
        this.styles.get(row)?.display !== "none" && this.styles.get(row.parentElement!)?.display !== "none",
    )
    const minimum: number[] = [],
      preferred: number[] = []
    for (const row of rows) {
      let col = 0
      for (const cell of row.cells) {
        if (this.styles.get(cell)?.display === "none") continue
        const min = this.intrinsic(cell, available, true),
          max = Math.max(min, this.intrinsic(cell, available))
        if (col + cell.colSpan > 4096) throw new RangeError("Table exceeds the column limit")
        for (let i = 0; i < cell.colSpan; i++, col++) {
          minimum[col] = Math.max(minimum[col] ?? 0, (min - gapX * (cell.colSpan - 1)) / cell.colSpan)
          preferred[col] = Math.max(preferred[col] ?? 0, (max - gapX * (cell.colSpan - 1)) / cell.colSpan)
        }
      }
    }
    return { minimum, preferred, gapX, gapY, rows }
  }

  private table(box: Box) {
    const { content: c, element } = box
    const { minimum, preferred, gapX, gapY, rows } = this.columns(element as HTMLTableElement, c.width)
    const total = preferred.reduce((a, b) => a + b, 0),
      low = minimum.reduce((a, b) => a + b, 0)
    const space = c.width - (preferred.length + 1) * gapX
    const widths = preferred.map((value, i) => {
      if (box.style["table-layout"] === "fixed" || !total) return space / preferred.length
      if (space >= total) return (value * space) / total
      const share = (value - minimum[i]) / (total - low || 1)
      return minimum[i] + share * Math.max(0, space - low)
    })
    let y = c.y + gapY
    const caption = (element as HTMLTableElement).caption
    const label =
      caption && this.styles.get(caption)?.display !== "none"
        ? this.box(caption, c, c.width, undefined, undefined, true)
        : null
    const below = label && (label.style["caption-side"] ?? box.style["caption-side"]) === "bottom"
    if (label && !below) {
      place(label, c.x, c.y)
      box.children.push(label)
      y += label.height
    }
    for (const row of rows) {
      let x = c.x + gapX,
        h = 0,
        col = 0
      const cells: Box[] = []
      for (const cell of row.cells) {
        if (this.styles.get(cell)?.display === "none") continue
        const width =
          widths.slice(col, col + cell.colSpan).reduce((a, b) => a + b, 0) + gapX * (cell.colSpan - 1)
        col += cell.colSpan
        const child = this.box(cell, c, width, undefined, undefined, true)
        place(child, x, y)
        x += child.width + gapX
        h = Math.max(h, child.height)
        cells.push(child)
      }
      for (const cell of cells) {
        const extra = h - cell.height
        if (cell.style["vertical-align"] === "middle")
          for (const child of cell.children) move(child, 0, extra / 2)
        cell.height = h
        cell.content.height += extra
      }
      const rect = { x: c.x + gapX, y, width: c.width - 2 * gapX, height: h }
      box.children.push({
        kind: "box",
        element: row,
        style: this.styles.get(row)!,
        ...rect,
        content: { ...rect },
        children: cells,
      })
      y += h + gapY
    }
    if (label && below) {
      place(label, c.x, y)
      box.children.push(label)
      y += label.height
    }
    return y - c.y
  }
}
