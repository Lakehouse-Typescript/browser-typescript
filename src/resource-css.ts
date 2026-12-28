import { list, parse, type Root } from "postcss"
import type { AssetError } from "./resource-options.js"

export interface Sheet {
  css: string
  url: string
}

// Output offsets point back into the original stylesheet, including redirects
// and nested imports wrapped in synthetic media, supports or layer rules.
export interface SheetSourceMap {
  css: string
  root: Sheet
  spans: { start: number; end: number; offset: number; sheet: Sheet }[]
}

function importSpec(params: string) {
  const tokens = list.space(params)
  const target = tokens.shift()
  if (!target) return
  const quoted = /^(['"])(.*)\1$/
  const href = quoted.exec(target)?.[2] ?? /^url\(\s*(.*?)\s*\)$/i.exec(target)?.[1]?.replace(quoted, "$2")
  if (!href) return
  const layer = /^layer(?:\(([^()]*)\))?$/i.exec(tokens[0])
  if (layer) tokens.shift()
  const supports = /^supports\((.*)\)$/i.exec(tokens[0])
  if (supports) tokens.shift()
  const media = tokens.join(" ")
  const wrappers = []
  if (layer) wrappers.push(`@layer ${layer[1] ?? ""}{`)
  if (supports) wrappers.push(`@supports (${supports[1]}){`)
  if (media) wrappers.push(`@media ${media}{`)
  return {
    href: href.replace(/\\(["' ()\\])/g, "$1"),
    before: wrappers.join(""),
    after: "}".repeat(wrappers.length),
  }
}

// Expand in source order. Preserve media conditions so a later resize can change which rules match.
export function cssImports(
  load: (url: string) => Promise<Sheet>,
  errors: AssetError[],
  maxBytes: number,
  signal?: AbortSignal,
  record?: (element: Element, source: SheetSourceMap) => void,
) {
  // Repeated imports may reuse a cached response many times. Bound the resulting CSS too.
  let remaining = maxBytes
  let count = 512
  async function visit(
    sheet: Sheet,
    ancestors: string[],
    start: number,
    spans: SheetSourceMap["spans"],
  ): Promise<string> {
    const { css, url } = sheet
    let result = "",
      offset = 0
    function append(end: number) {
      if (end <= offset) return
      const at = start + result.length
      spans.push({ start: at, end: at + end - offset, offset, sheet })
      result += css.slice(offset, end)
    }
    if (!/@import/i.test(css)) {
      append(css.length)
      return result
    }
    let root: Root
    try {
      root = parse(css)
    } catch {
      append(css.length)
      return result
    }
    for (const rule of root.nodes) {
      if (rule.type === "comment") continue
      if (rule.type !== "atrule" || rule.nodes) break
      if (/^(charset|layer)$/i.test(rule.name)) continue
      if (rule.name.toLowerCase() !== "import") break
      const spec = importSpec(rule.params)
      if (!spec || !rule.source?.end) continue
      signal?.throwIfAborted()
      if (--count < 0) {
        if (count === -1) errors.push({ url, message: "Page exceeds 512 stylesheet imports" })
        break
      }
      append(rule.source.start!.offset)
      offset = rule.source.end.offset
      let target = spec.href
      try {
        target = new URL(target, url).href
        if (target.startsWith("file:") && !url.startsWith("file:")) {
          throw new Error("Only local stylesheets can import files")
        }
        if (ancestors.length >= 8) throw new Error("Stylesheet import depth exceeds 8")
        const child = await load(target)
        if (child.url === url || ancestors.includes(child.url)) throw new Error("Cyclic stylesheet import")
        remaining -= Buffer.byteLength(child.css)
        if (remaining < 0) throw new Error("Expanded stylesheet byte limit reached")
        const content = await visit(
          child,
          [...ancestors, url],
          start + result.length + spec.before.length,
          spans,
        )
        result += spec.before + content + spec.after + "\n"
      } catch (error) {
        signal?.throwIfAborted()
        errors.push({ url: target, message: error instanceof Error ? error.message : String(error) })
      }
    }
    append(css.length)
    return result
  }
  return async (sheet: Sheet, ancestors: string[] = [], element?: Element) => {
    const spans: SheetSourceMap["spans"] = []
    const css = await visit(sheet, ancestors, 0, spans)
    if (element) record?.(element, { css, root: sheet, spans })
    return css
  }
}
