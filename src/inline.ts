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
import { hasTextProfile, copyTextProfile, logicalNeighbor } from "./text-layout.js"
import { fontHeight, measure, lineBreaks, visualRange } from "./paint-text.js"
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
  copyTextProfile(style, copy)
  for (const side of ["left", "right"]) {
    if (side === "left" ? first : last) continue
    copy["border-" + side + "-width"] = "0px"
    copy["padding-" + side] = "0px"
    copy["border-top-" + side + "-radius"] = "0px"
    copy["border-bottom-" + side + "-radius"] = "0px"
  }
  return copy
}

const hasRTL = (text: string) =>
  /[\u0590-\u08ff\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u.test(
    text,
  )

// Layout and text extraction keep DOM order. Place separate inline fragments
// in visual order, using the whole line for the direction of neutral spaces.
function orderInlines(items: (Box | TextRun)[], style: Style, basis: number, viewport: Viewport): string {
  let text = ""
  const entries = items.map((item) => {
    const start = text.length
    if (item.kind === "text") text += item.text
    else if (item.style.display === "inline" && item.children.length && !isReplaced(item.element))
      text += orderInlines(item.children, item.style, basis, viewport)
    else text += "\ufffc"
    const e = item.kind === "box" ? edges(item.style, basis, viewport) : undefined
    return { item, start, end: text.length, left: e?.ml ?? 0, right: e?.mr ?? 0, rank: 0 }
  })
  if (entries.length < 2 || (style.direction !== "rtl" && !hasRTL(text))) return text
  const visual = visualRange(text, style)
  if (!visual) return text
  for (const entry of entries) entry.rank = visual(entry.start, entry.end).left
  let x = entries[0].item.x - entries[0].left
  entries.sort((a, b) => a.rank - b.rank)
  if (entries.every(({ item }, index) => item === items[index])) return text
  for (const { item, left, right } of entries) {
    place(item, x + left, item.y)
    x += left + item.width + right
  }
  return text
}

export function inlineFlow(
  parent: Box,
  nodes: Node[],
  start: number,
  viewport: Viewport,
  styles: Map<Element, Style>,
  layout: ItemLayout,
  absolute: (el: Element, x: number, y: number) => void,
  fragmenting = false,
) {
  const { content: c, style: s } = parent
  const tokens: Token[] = []
  const wrappers: Wrapper[] = []
  const outside: Wrapper[] = []

  // Determine both outer edges before breaking lines. An end border can be the
  // difference between fitting the final word here and moving it to the next line.
  function emit(kind: Token["kind"], element: Element, style: Style, text = "") {
    const index = tokens.length
    tokens.push({
      kind,
      element,
      style,
      text,
      index,
      wrappers: wrappers.length ? wrappers.slice() : outside,
      leading: 0,
      trailing: 0,
    })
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
      const raw = node.nodeValue ?? ""
      const text = transform(raw.includes("\r") ? raw.replace(/\r\n?/g, "\n") : raw, style)
      const breakWords =
        white !== "pre" && white !== "nowrap" && style["word-break"] !== "keep-all" && hasTextProfile(style)
      for (const part of text.match(/\n|[ \t\f]+|[^ \t\n\f]+/gu) ?? []) {
        if (part === "\n" && (preserve || white === "pre-line")) emit("break", element, style)
        else if (!preserve && /^[ \t\n\f]/.test(part)) emit("space", element, style, " ")
        else {
          if (!breakWords && !part.includes("\t")) {
            emit("word", element, style, part)
            continue
          }
          const word = part.replace(/\t/g, "        ")
          const points = breakWords && word.length > 1 ? lineBreaks(word, style) : undefined
          let offset = 0
          for (const end of points ?? []) {
            if (end > offset) emit("word", element, style, word.slice(offset, end))
            offset = end
          }
          if (offset < word.length) emit("word", element, style, word.slice(offset))
        }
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

  const shaped = hasTextProfile(s)
  const rtl = shaped && s.direction === "rtl"
  let y = start,
    indent = start === 0 ? length(s["text-indent"], c.width, s, viewport) : 0,
    used = indent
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
    let justify = s.display?.includes("flex") ? s["justify-content"] : s["text-align"]
    if (rtl && (justify === "start" || justify === "end")) justify = justify === "start" ? "right" : "left"
    const origin = c.x + alignment(justify, c.width - used, 1).start - (rtl ? indent : 0)
    const firstChild = parent.children.length
    // In mixed content a separator may appear on the opposite side of a
    // span. Keep it independent until the full line has been reordered.
    const bidi =
      shaped &&
      line.some(({ token }) => token.element !== line[0].token.element) &&
      (rtl || line.some(({ token }) => hasRTL(token.text) || token.style.direction === "rtl"))
    let lastText: TextRun | undefined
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
      if (bidi) {
        if (lastText && run.kind === "text" && Math.abs(lastText.x + lastText.width - run.x) < 0.001)
          logicalNeighbor.set(run, lastText)
        lastText = run.kind === "text" ? run : undefined
      }
      if (
        !bidi &&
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
    if (bidi) orderInlines(parent.children.slice(firstChild), s, c.width, viewport)
    // Ink, padding and a tall font can extend above the line's logical
    // start. Retain that start relative to the child so it follows reflow.
    if (fragmenting)
      for (let i = firstChild; i < parent.children.length; i++) {
        const child = parent.children[i]
        child.line = { offset: c.y + y - child.y, height }
      }
    y += height
    indent = 0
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
    let space = pending ? measure(" ", pending.style) : 0
    // Kerning may cross a collapsed separator. Shape the boundary in the
    // same context as intrinsic sizing before deciding whether to wrap.
    const previous = line.at(-1)?.run
    if (
      pending &&
      previous?.kind === "text" &&
      previous.style === token.style &&
      pending.style === token.style &&
      token.kind === "word" &&
      hasTextProfile(token.style)
    ) {
      const a = previous.text,
        b = token.text
      space = measure(a + " " + b, token.style) - previous.width - measure(b, token.style)
    }
    if (wrap && line.length && used + space + width > c.width + 0.001) flush()
    if (pending) {
      // A collapsed separator between two elements belongs to their shared container.
      if (!pending.wrappers.length && pending.element === parent.element && pending.style === s)
        textPart(pending, " ", space)
      else {
        const wrappers = pending.wrappers.filter((w) => w.first < pending!.index && w.last >= token.index)
        const owner = wrappers.at(-1)
        textPart(
          { ...pending, wrappers, element: owner?.element ?? parent.element, style: owner?.style ?? s },
          " ",
          space,
        )
      }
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
        (!shaped && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)))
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
