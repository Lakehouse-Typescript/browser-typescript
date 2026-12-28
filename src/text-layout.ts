import { webFontMatcher, type WebFont, type LoadedFonts } from "./font-loading.js"
import { readFileSync } from "node:fs"
import { list } from "postcss"
import { peer } from "./peers.js"
import type { Style } from "./style.js"
import type { TextLayoutOptions, Viewport } from "./public.js"
import type { TextRun } from "./types.js"

type Font = WebFont
type StyleOptions = {
  fontSize: number
  fontId?: string
  direction: "ltr" | "rtl"
  letterSpacing: number
  wordSpacing: number
  features?: { kern: boolean }
}
export interface ShapedRun {
  fontId: string
  start: number
  end: number
  direction: "ltr" | "rtl"
  x: number
  width: number
  ascent: number
  descent: number
  glyphs: { advance: number }[]
}
export interface Shaper {
  metrics(style: StyleOptions): { ascent: number; descent: number }
  shape(text: string, style: StyleOptions): ShapedRun[]
  tracePath(runs: ShapedRun[], sink: unknown, x: number, y: number): void
  breakPoints(text: string): number[]
}
interface LayoutPackage {
  TextLayout: new (fonts: Font[]) => Shaper
}

class Face {
  readonly layout: Shaper
  readonly #sources = new Map<string, Uint8Array>()
  constructor(file: string | Uint8Array, other: Font[], order: string[]) {
    const { TextLayout } = peer<LayoutPackage>("text-layout-typescript")
    const primary = {
      id: "@default",
      data: typeof file === "string" ? readFileSync(new URL("../fonts/" + file, import.meta.url)) : file,
    }
    const fonts = [primary, ...other]
    for (const { id, data } of fonts) this.#sources.set(id, data)
    const byId = new Map(fonts.map((font) => [font.id, font]))
    this.layout = new TextLayout(order.map((id) => byId.get(id)!))
  }
  file(id: string) {
    return this.#sources.get(id)!
  }
}

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" })

// The visual advances include context-sensitive joining and kerning. Measuring
// a prefix in isolation would give an Arabic letter a different final form.
function caretMap(part: ShapedRun, text: string, count: (value: string) => number) {
  const rtl = part.direction === "rtl"
  const n = part.glyphs.length
  const edges = [0]
  for (let i = 0; i < n; i++) edges.push(edges[i] + part.glyphs[rtl ? n - 1 - i : i].advance)
  const offsets = [0]
  for (const { index, segment } of graphemes.segment(text)) offsets.push(index + segment.length)
  const last = offsets.length - 1
  // Measure each word once on a long line with ligatures or combining marks.
  // Use these boundaries only if their counts agree with full-line shaping.
  const whole = { start: 0, end: last, first: 0, limit: n }
  const words: (typeof whole)[] = []
  if (last !== n && last > 32) {
    let start = 0,
      first = 0
    for (let end = 1; end <= last; end++) {
      if (end !== last && !/\s/u.test(text[offsets[end] - 1])) continue
      if (start === 0 && end === last) break
      const limit = first + count(text.slice(offsets[start], offsets[end]))
      const word = { start, end, first, limit }
      for (let i = start; i < end; i++) words.push(word)
      start = end
      first = limit
    }
    if (first !== n) words.length = 0
  }
  const positions = new Map<number, number>()
  function position(i: number) {
    if (i === 0) return 0
    if (i === last) return part.width
    if (last === n) return edges[i]
    const known = positions.get(i)
    if (known !== undefined) return known
    // When glyphs and graphemes differ, use counts to locate each boundary
    // in the original run. Divide a shared ligature between its graphemes.
    const { start, end, first, limit } = words[i] ?? whole
    if (i === start) return edges[first]
    const before = (j: number) => first + count(text.slice(offsets[start], offsets[j]))
    const after = (j: number) => limit - count(text.slice(offsets[j], offsets[end]))
    const a = Math.max(0, Math.min(n, after(i))),
      b = Math.max(0, Math.min(n, before(i)))
    let value = edges[b]
    if (a < b) {
      let lo = i - 1,
        hi = i + 1
      while (lo > start && before(lo) > a) lo--
      while (hi < end && after(hi) < b) hi++
      value = edges[a] + ((edges[b] - edges[a]) * (i - lo)) / (hi - lo)
    }
    positions.set(i, value)
    return value
  }
  return (at: number, end: boolean) => {
    let lo = 0,
      hi = last
    const index = at - part.start
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (offsets[mid] < index) lo = mid + 1
      else hi = mid
    }
    const advance = position(!end && offsets[lo] > index ? Math.max(0, lo - 1) : lo)
    return part.x + (rtl ? part.width - advance : advance)
  }
}

class StyledText {
  readonly layout: Shaper
  readonly options: StyleOptions
  readonly #cache = new Map<string, ShapedRun[]>()
  constructor(
    readonly face: Face,
    style: Style,
    preferred?: string,
  ) {
    this.layout = face.layout
    this.options = {
      fontSize: parseFloat(style["font-size"] || "16px"),
      direction: style.direction === "rtl" ? "rtl" : "ltr",
      fontId: preferred,
      letterSpacing: parseFloat(style["letter-spacing"]) || 0,
      wordSpacing: parseFloat(style["word-spacing"]) || 0,
      features: style["font-kerning"] === "none" ? { kern: false } : undefined,
    }
  }
  runs(text: string) {
    const present = this.#cache.get(text)
    if (present) return present
    const runs = this.layout.shape(text, this.options)
    if (text.length <= 96) {
      if (this.#cache.size >= 128) this.#cache.delete(this.#cache.keys().next().value!)
      this.#cache.set(text, runs)
    }
    return runs
  }
  measure(text: string) {
    const last = this.runs(text).at(-1)
    return last ? last.x + last.width : 0
  }
  visualRange(text: string) {
    const parts = this.runs(text)
    const maps = new Map<ShapedRun, ReturnType<typeof caretMap>>()
    const count = (value: string) => this.runs(value).reduce((n, r) => n + r.glyphs.length, 0)
    return (start: number, end: number) => {
      let left = Infinity,
        right = -Infinity
      for (const part of parts) {
        if (part.end <= start || part.start >= end) continue
        let a = part.x,
          b = a + part.width
        if (start > part.start || end < part.end) {
          let caret = maps.get(part)
          if (!caret) {
            caret = caretMap(part, text.slice(part.start, part.end), count)
            maps.set(part, caret)
          }
          a = caret(Math.max(start, part.start), false)
          b = caret(Math.min(end, part.end), true)
        }
        left = Math.min(left, a, b)
        right = Math.max(right, a, b)
      }
      return left > right ? { left: 0, right: 0 } : { left, right }
    }
  }
  metrics() {
    return this.layout.metrics(this.options)
  }
}

// Styles belong to one layout snapshot. Weak keys keep page settings separate,
// including while a print layout and the screen snapshot coexist.
const styled = new WeakMap<Style, StyledText>()
const profiles = new WeakMap<Style, TextProfile>()
const webFonts = new WeakMap<Style, Map<string, WebFont[]>>()
// Reordering can put another word between two adjacent DOM fragments.
// Preserve the original adjacency for text extraction and search.
export const logicalNeighbor = new WeakMap<TextRun, TextRun>()
export function textFor(style: Style, file: string | Uint8Array) {
  const profile = profiles.get(style)
  if (!profile) return
  let result = styled.get(style)
  if (!result) {
    result = profile.forStyle(style, file)
    styled.set(style, result)
  }
  return result
}
export function copyTextProfile(source: Style, target: Style) {
  const profile = profiles.get(source)
  if (profile) profiles.set(target, profile)
  const fonts = webFonts.get(source)
  if (fonts) webFonts.set(target, fonts)
}
export const hasTextProfile = (style: Style) => profiles.has(style)

export class TextProfile {
  readonly #faces = new Map<string | Uint8Array, Map<string, Face>>()
  readonly #fonts: Font[]
  readonly #native: boolean
  #current?: LoadedFonts
  constructor(options: TextLayoutOptions) {
    peer<LayoutPackage>("text-layout-typescript")
    this.#native = options === "native"
    const fonts = typeof options === "object" ? (options.fonts ?? []) : []
    const names = new Set<string>()
    this.#fonts = fonts.map(({ family, data }) => {
      const id = family.trim().toLowerCase()
      if (!id || names.has(id) || id === "@default" || !(data instanceof Uint8Array) || !data.length)
        throw new TypeError("Provide unique font family names and local font bytes")
      names.add(id)
      return { id, data: Uint8Array.from(data) }
    })
  }
  bind(
    styles: Map<Element, Style>,
    fonts?: LoadedFonts,
    viewport?: Viewport,
    medium: "screen" | "print" = "screen",
  ) {
    if (fonts !== this.#current) {
      this.#current = fonts
      this.#faces.clear()
    }
    const match =
      fonts?.catalog.faces.length && viewport ? webFontMatcher(fonts, viewport, medium) : undefined
    if (!match && this.#native) return
    for (const style of styles.values()) {
      if (match) {
        const selected = new Map<string, WebFont[]>()
        for (const part of list.comma(style["font-family"] || "")) {
          const name = part.toLowerCase().replace(/^(['"])(.*)\1$/, "$2")
          const choices = match(name, style)
          if (choices.length) selected.set(name, choices)
        }
        if (selected.size) webFonts.set(style, selected)
        else if (this.#native) continue
      }
      profiles.set(style, this)
    }
  }
  forStyle(style: Style, file: string | Uint8Array) {
    const families = new Set<string>()
    const loaded = webFonts.get(style)
    const web: WebFont[] = []
    for (const part of list.comma(style["font-family"] || "")) {
      const name = part.toLowerCase().replace(/^(['"])(.*)\1$/, "$2")
      const matches = loaded?.get(name)
      if (matches) {
        for (const font of matches) {
          families.add(font.id)
          web.push(font)
        }
      } else if (this.#fonts.some((font) => font.id === name)) families.add(name)
      else if (bundledFamily(name)) families.add("@default")
    }
    if (!families.size) families.add("@default")
    for (const font of this.#fonts) families.add(font.id)
    families.add("@default")
    const order = [...families]
    const key = JSON.stringify(order)
    let choices = this.#faces.get(file)
    if (!choices) this.#faces.set(file, (choices = new Map()))
    let face = choices.get(key)
    if (!face) {
      face = new Face(file, web.length ? [...this.#fonts, ...web] : this.#fonts, order)
      choices.set(key, face)
    }
    return new StyledText(face, style, order[0])
  }
}

export function bundledFamily(name: string) {
  if (/^(monospace|ui-monospace|courier( new)?|consolas|liberation mono)$/.test(name)) return "Mono"
  if (/^(serif|ui-serif|times( new roman)?|georgia|liberation serif)$/.test(name)) return "Serif"
  if (
    /^(sans-serif|ui-sans-serif|system-ui|arial|helvetica( neue)?|verdana|liberation sans|-apple-system)$/.test(
      name,
    )
  )
    return "Sans"
  return undefined
}
