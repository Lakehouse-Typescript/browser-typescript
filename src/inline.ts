import {
  alignment,
  edges,
  inline,
  isReplaced,
  lineHeight,
  place,
  positioned,
  type Edges,
  type ItemLayout,
} from "./geometry.js"
import { fontHeight, measure } from "./paint-text.js"
import { length, type Style } from "./style.js"
import type { Box, TextRun, Viewport } from "./types.js"

export function transform(text: string, s: Style) {
  switch (s["text-transform"]) {
    case "uppercase":
      return text.toUpperCase()
    case "lowercase":
      return text.toLowerCase()
    case "capitalize":
      return text.replace(/(^|\s)(\p{L})/gu, (c) => c.toUpperCase())
    default:
      return text
  }
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" })
interface Wrapper {
  element: Element
  style: Style
  edge: Edges
  height: number
  first: number
  last: number
}

interface Token {
  kind: "word" | "space" | "break" | "box" | "absolute" | "empty"
  element: Element
  style: Style
  text: string
  wrappers: Wrapper[]
  index: number
  leading: number
  trailing: number
}

interface Fragment {
  token: Token
  run?: Box | TextRun
  left: number
  right: number
  first: boolean
  last: boolean
  top: number
  bottom: number
}

function sliced(style: Style, first: boolean, last: boolean): Style {
  if (first && last) return style
  const copy = { ...style }
  for (const side of ["left", "right"]) {
    if (side === "left" ? first : last) continue
    copy["border-" + side + "-width"] = "0px"
    copy["padding-" + side] = "0px"
    copy["border-top-" + side + "-radius"] = "0px"
    copy["border-bottom-" + side + "-radius"] = "0px"
  }
  return copy
}

export function inlineFlow(
  parent: Box,
  nodes: Node[],
  start: number,
  viewport: Viewport,
  styles: Map<Element, Style>,
  layout: ItemLayout,
  absolute: (el: Element, x: number, y: number) => void,
) {
  const { content: c, style: s } = parent
  const tokens: Token[] = []
  const wrappers: Wrapper[] = []

  // Determine both outer edges before breaking lines. An end border can be the
  // difference between fitting the final word here and moving it to the next line.
  function emit(kind: Token["kind"], element: Element, style: Style, text = "") {
    const index = tokens.length
    tokens.push({ kind, element, style, text, index, wrappers: wrappers.slice(), leading: 0, trailing: 0 })
    if (kind === "space" || kind === "break" || kind === "absolute") return
    for (const wrapper of wrappers) {
      if (wrapper.first < 0) wrapper.first = index
      wrapper.last = index
    }
  }
  function visit(node: Node, element: Element, style: Style) {
    if (node.nodeType === 3) {
      const white = style["white-space"]
      const preserve = /^(pre|pre-wrap|break-spaces)$/.test(white)
      const text = transform((node.nodeValue ?? "").replace(/\r\n?/g, "\n"), style)
      for (const [part] of text.matchAll(/\n|[ \t\f]+|[^ \t\n\f]+/gu)) {
        if (part === "\n" && (preserve || white === "pre-line")) emit("break", element, style)
        else if (!preserve && /^[ \t\n\f]/.test(part)) emit("space", element, style, " ")
        else emit("word", element, style, part.replace(/\t/g, "        "))
      }
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const child = styles.get(el)
    if (!child || child.display === "none") return
    if (positioned(child)) {
      emit("absolute", el, child)
      return
    }
    if (el.localName === "br") {
      emit("break", el, child)
      return
    }
    if (child.display === "contents") {
      for (let n = el.firstChild; n; n = n.nextSibling) visit(n, el, child)
      return
    }
    if ((child.display === "inline" || !child.display) && !isReplaced(el)) {
      const edge = edges(child, c.width, viewport)
      const wrapper: Wrapper = {
        element: el,
        style: child,
        edge,
        height: fontHeight(child),
        first: -1,
        last: -1,
      }
      wrappers.push(wrapper)
      for (let n = el.firstChild; n; n = n.nextSibling) visit(n, el, child)
      if (wrapper.first < 0 && (edge.horizontal || edge.vertical || edge.ml || edge.mr))
        emit("empty", el, child)
      if (wrapper.first >= 0) {
        tokens[wrapper.first].leading += edge.ml + edge.left
        tokens[wrapper.last].trailing += edge.right + edge.mr
      }
      wrappers.pop()
      return
    }
    emit("box", el, child)
  }
  for (const n of nodes) visit(n, parent.element, s)

  let y = start,
    used = start === 0 ? length(s["text-indent"], c.width, s, viewport) : 0
  let pending: Token | undefined
  let line: Fragment[] = []
  function flush(forced = false) {
    pending = undefined
    if (!line.length && !forced) return
    let height = lineHeight(s)
    let atomic = false
    for (const { token, run, top, bottom } of line) {
      if (run) height = Math.max(height, run.height + top + bottom)
      if (run?.kind === "box" && inline(run.style)) atomic = true
      for (const w of token.wrappers) height = Math.max(height, lineHeight(w.style))
    }
    const justify = s.display?.includes("flex") ? s["justify-content"] : s["text-align"]
    const origin = c.x + alignment(justify, c.width - used, 1).start
    // The line contributes its own scrollable area even if a child moves
    // back inside the viewport. Keep it local so the parent can still move.
    if (atomic) {
      const extent = (parent.lineExtent ??= { width: 0, height: 0 })
      extent.width = Math.max(extent.width, origin - c.x + used)
      extent.height = Math.max(extent.height, y + height)
    }
    const open: Box[] = []
    const end = line.at(-1)
    for (const { token, run, left, right, first, last, top, bottom } of line) {
      let level = 0
      while (level < open.length && open[level].element === token.wrappers[level]?.element) level++
      open.length = level
      let x = origin + left,
        far = origin + right
      for (const [i, w] of token.wrappers.entries()) {
        const starts = first && token.index === w.first,
          ends = last && token.index === w.last
        const { edge: e, element } = w
        if (starts) x += e.ml
        if (ends) far -= e.mr
        if (i >= open.length) {
          const finishes = end && (w.last < end.token.index || (w.last === end.token.index && end.last))
          const style = sliced(w.style, starts, !!finishes)
          // Vertical padding paints outside the font box without changing the line advance.
          const top = c.y + y + Math.floor((height - w.height) / 2)
          const fragment: Box = {
            kind: "box",
            element,
            style,
            x,
            y: top - e.top,
            width: 0,
            height: w.height + e.vertical,
            children: [],
            content: { x: x + (starts ? e.left : 0), y: top, width: 0, height: w.height },
          }
          ;(open.at(-1) ?? parent).children.push(fragment)
          open.push(fragment)
        }
        const fragment = open[i]
        fragment.width = Math.max(0, far - fragment.x)
        if (starts) x += e.left
        if (ends) far -= e.right
        fragment.content.width = Math.max(0, far - fragment.content.x)
      }
      if (!run) continue
      const v = run.style["vertical-align"]
      const slack = height - top - bottom - run.height
      const dy =
        v === "top" || v === "text-top"
          ? 0
          : v === "bottom" || v === "text-bottom" || (run.kind === "box" && v !== "middle")
            ? slack
            : slack / 2
      // Keep fractional leading so splitting text into inline fragments
      // does not move its baseline relative to the surrounding line.
      place(run, origin + run.x, c.y + y + top + dy)
      const children = (open.at(-1) ?? parent).children
      const previous = children.at(-1)
      if (
        run.kind === "text" &&
        previous?.kind === "text" &&
        previous.element === run.element &&
        previous.style === run.style &&
        previous.y === run.y &&
        Math.abs(previous.x + previous.width - run.x) < 0.001
      ) {
        previous.text += run.text
        previous.width += run.width
      } else children.push(run)
    }
    y += height
    used = 0
    line = []
  }
  function textPart(token: Token, text: string, width: number, first = true, last = true) {
    const { element, style } = token
    const left = used
    if (first) used += token.leading
    // Line leading separates rows, but does not extend an inline link's hit area.
    const height = Math.min(lineHeight(style), token.wrappers.at(-1)?.height ?? Infinity)
    const run: TextRun | undefined = text
      ? { kind: "text", element, style, text, x: used, y: 0, width, height }
      : undefined
    used += width + (last ? token.trailing : 0)
    line.push({ token, run, left, right: used, first, last, top: 0, bottom: 0 })
  }
  function before(token: Token, width: number, wrap: boolean) {
    const space = pending ? measure(" ", pending.style) : 0
    if (wrap && line.length && used + space + width > c.width + 0.001) flush()
    if (pending) {
      // A collapsed separator between two elements belongs to their shared container.
      const wrappers = pending.wrappers.filter((w) => w.first < pending!.index && w.last >= token.index)
      const owner = wrappers.at(-1)
      textPart(
        { ...pending, wrappers, element: owner?.element ?? parent.element, style: owner?.style ?? s },
        " ",
        space,
      )
      pending = undefined
    }
  }
  for (const token of tokens) {
    const { element, style, kind, text, leading, trailing } = token
    if (kind === "absolute") {
      absolute(element, c.x + used, c.y + y)
      continue
    }
    if (kind === "break") {
      flush(true)
      continue
    }
    if (kind === "space") {
      if (line.length) pending ??= token
      continue
    }
    if (kind === "box") {
      if (!inline(style)) flush()
      const box = layout(element)
      const e = edges(style, c.width, viewport)
      const width = leading + e.ml + box.width + e.mr + trailing
      before(token, width, (token.wrappers.at(-1)?.style ?? s)["white-space"] !== "nowrap")
      const left = used
      place(box, left + leading + e.ml, 0)
      used += width
      line.push({ token, run: box, left, right: used, first: true, last: true, top: e.mt, bottom: e.mb })
      if (!inline(style)) flush()
      continue
    }
    const wrap = !/^(nowrap|pre)$/.test(style["white-space"])
    const width = measure(text, style)
    const total = leading + width + trailing
    const split =
      wrap &&
      (style["word-break"] === "break-all" ||
        /^(break-word|anywhere)$/.test(style["overflow-wrap"]) ||
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text))
    if (text && split && used + total + (pending ? measure(" ", pending.style) : 0) > c.width) {
      if (style["word-break"] !== "break-all" && total <= c.width) before(token, total, true)
      for (const { segment, index } of graphemes.segment(text)) {
        const w = measure(segment, style)
        const first = index === 0,
          last = index + segment.length === text.length
        before(token, w + (first ? leading : 0) + (last ? trailing : 0), true)
        textPart(token, segment, w, first, last)
      }
    } else {
      before(token, total, wrap)
      textPart(token, text, width)
    }
  }
  flush()
  return y - start
}
