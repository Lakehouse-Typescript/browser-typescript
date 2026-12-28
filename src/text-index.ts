import { mapped } from "./compositor.js"
import { hasTextProfile, logicalNeighbor } from "./text-layout.js"
import { bounds } from "./geometry.js"
import { measure, visualRange } from "./paint-text.js"
import type { Rect, TextRun } from "./types.js"
import type { TextMatch } from "./public.js"

function combine(runs: TextRun[], offsets?: number[]) {
  let output = "",
    previous: TextRun | undefined
  for (const run of runs) {
    if (previous) {
      const gap = run.x - previous.x - previous.width
      if (run.y >= previous.y + previous.height - 0.001 || run.y + run.height <= previous.y) output += "\n"
      else if (
        gap > 1 &&
        logicalNeighbor.get(run) !== previous &&
        !/\s$/.test(previous.text) &&
        !/^\s/.test(run.text)
      )
        output += " "
    }
    offsets?.push(output.length)
    output += run.text
    previous = run
  }
  return output
}

// In the bundled fonts printable ASCII needs at most the preceding glyph for
// pair kerning. Keep whole-prefix shaping for complex scripts and spacing.
// At integral sizes each advance is a multiple of (size & -size) / 2048 px.
// Stay within the 24-bit significand of the native float advance.
function incremental(run: TextRun) {
  const { style, text } = run
  const size = parseFloat(style["font-size"])
  return (
    text.length >= 128 &&
    !hasTextProfile(style) &&
    style.direction === "ltr" &&
    !parseFloat(style["letter-spacing"]) &&
    !parseFloat(style["word-spacing"]) &&
    Number.isInteger(size) &&
    run.width < 8192 * (size & -size) &&
    !/[^\x20-\x7e]/.test(text)
  )
}

// Matches and their endpoints arrive in order, so keep only one prefix.
function advances() {
  let current: TextRun | undefined,
    offset = 0,
    width = 0,
    simple = false
  return (run: TextRun, end: number) => {
    if (end <= 0) return 0
    if (run !== current) {
      current = run
      offset = width = 0
      simple = incremental(run)
    }
    end = Math.min(end, run.text.length)
    if (end === offset) return width
    const from = simple && offset ? offset - 1 : 0
    const base = from ? width - measure(run.text[from], run.style) : 0
    width = base + measure(run.text.slice(from, end), run.style)
    offset = end
    return width
  }
}

interface Range {
  first: number
  last: number
  contiguous: boolean
}

// One instance belongs to one layout. Scrolling changes fixed positions, so
// search results are assembled from the live scroll offset on each call.
export class TextIndex {
  readonly #runs: TextRun[]
  readonly #offsets: number[] = []
  readonly #output: string
  #ranges?: Map<Element, Range>
  #last?: { text: string; x: number; y: number; results: TextMatch[] }

  constructor(
    runs: TextRun[],
    private readonly sticky = false,
  ) {
    this.#runs = runs
    this.#output = combine(runs, this.#offsets)
  }

  text(element: Element) {
    if (element === element.ownerDocument.documentElement) return this.#output.trim()
    if (!this.#ranges) {
      this.#ranges = new Map()
      for (const [i, run] of this.#runs.entries()) {
        // Use DOM ancestry, including display:contents and fragmented inlines.
        for (let el: Element | null = run.element; el; el = el.parentElement) {
          const range = this.#ranges.get(el)
          if (range) {
            if (range.last !== i - 1) range.contiguous = false
            range.last = i
          } else this.#ranges.set(el, { first: i, last: i, contiguous: true })
        }
      }
    }
    const range = this.#ranges.get(element)
    if (!range) return ""
    const { first, last, contiguous } = range
    if (!contiguous)
      return combine(this.#runs.slice(first, last + 1).filter((run) => element.contains(run.element))).trim()
    return this.#output.slice(this.#offsets[first], this.#offsets[last] + this.#runs[last].text.length).trim()
  }

  find(text: string, fixed: Set<Element>, x: number, y: number): TextMatch[] {
    if (!fixed.size && !this.sticky) x = y = 0
    if (this.#last?.text === text && this.#last.x === x && this.#last.y === y)
      return this.#last.results.map((match) => ({ ...match }))
    const expression = text
      .trim()
      .split(/\s+/)
      .map((word) => word.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"))
      .join("\\s+")
    const matches: TextMatch[] = []
    const advance = advances()
    let selected: TextRun | undefined
    let visual: ReturnType<typeof visualRange>
    let first = 0
    const runs = this.#runs,
      offsets = this.#offsets
    for (const match of this.#output.matchAll(new RegExp(expression, "giu"))) {
      const start = match.index,
        end = start + match[0].length
      while (first < runs.length && offsets[first] + runs[first].text.length <= start) first++
      const rects: Rect[] = []
      let element = runs[first].element
      for (let i = first; i < runs.length && offsets[i] < end; i++) {
        const run = runs[i],
          offset = offsets[i]
        if (element !== run.element)
          while (!element.contains(run.element) && element.parentElement) element = element.parentElement
        if (selected !== run) {
          selected = run
          visual = visualRange(run.text, run.style)
        }
        const range = visual?.(start - offset, end - offset)
        const left = range?.left ?? advance(run, start - offset)
        const right = range?.right ?? advance(run, end - offset)
        const anchored = fixed.has(run.element)
        const rect = mapped(run, { x: run.x + left, y: run.y, width: right - left, height: run.height })
        if (anchored) {
          rect.x += x
          rect.y += y
        }
        rects.push(rect)
      }
      matches.push({ ...bounds(rects)!, element, text: match[0] })
    }
    if (text.length <= 256 && matches.length <= 4096) {
      this.#last = { text, x, y, results: matches.map((match) => ({ ...match })) }
    }
    return matches
  }
}
