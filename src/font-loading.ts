import { readFileSync } from "node:fs"
import { peer } from "./peers.js"
import { matchesMedia } from "./css-media.js"
import type { SheetSourceMap } from "./resource-css.js"
import type { AssetError } from "./resource-options.js"
import type { Viewport } from "./public.js"
import type { Style } from "./style.js"

type Ranges = readonly (readonly [number, number])[]
interface Rule {
  family: string
  style: string
  weight: string
  stretch: string
  display: string
  unicodeRange: string
  ranges: Ranges
  media: readonly string[]
  supports: readonly string[]
}
interface Face {
  rule: Rule
  status: "loaded" | "error"
  font?: { data: Uint8Array }
  error?: AssetError
}
interface Query {
  families: string[]
  weight?: string
  style?: string
  stretch?: string
}
interface Catalog {
  ready: Promise<unknown>
  faces: readonly Face[]
  errors: AssetError[]
  match(query: string | Query, text?: string, include?: (face: Face) => boolean): Face[]
}
interface FontPackage {
  parseFontFaces(
    css: string,
    options: { media: string; baseURL: (offset: number) => string; limit: number },
  ): Rule[]
  parseFontQuery(cssFont: string): Query
  FontCatalog: new (
    rules: Rule[],
    options: {
      fetch: (url: string) => Promise<Uint8Array>
      local: (name: string) => Uint8Array | undefined
      signal?: AbortSignal
      maxDecodedBytes: number
    },
  ) => Catalog
}
export function requireFontLoading() {
  return peer<FontPackage>("font-loading-typescript")
}

export interface WebFont {
  id: string
  data: Uint8Array
  unicodeRanges?: Ranges
}
export interface LoadedFonts {
  document: Document
  catalog: Catalog
  ids: Map<Face, number>
}

// CSS local() only sees the typefaces shipped with this package.
const localFaces = new Map<string, string>()
for (const family of ["Mono", "Sans", "Serif"]) {
  for (const style of ["Regular", "Bold", "Italic", "Bold Italic"]) {
    const postscript = "Liberation" + family + "-" + style.replaceAll(" ", "")
    const file = postscript + ".ttf"
    localFaces.set(postscript.toLowerCase(), file)
    localFaces.set(("Liberation " + family + " " + style).toLowerCase(), file)
    if (style === "Regular") {
      localFaces.set(("Liberation " + family).toLowerCase(), file)
      localFaces.set(("Liberation" + family).toLowerCase(), file)
    }
  }
}
function bundledFace(name: string) {
  const file = localFaces.get(name.trim().toLowerCase())
  return file ? readFileSync(new URL("../fonts/" + file, import.meta.url)) : undefined
}

export async function loadDocumentFonts(
  document: Document,
  sheets: Map<Element, string>,
  sources: Map<Element, SheetSourceMap>,
  errors: AssetError[],
  fetch: (url: string) => Promise<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<LoadedFonts> {
  const { parseFontFaces, FontCatalog } = requireFontLoading()
  const rules: Rule[] = []
  for (const el of document.querySelectorAll("style,link")) {
    if (el.hasAttribute("disabled") || el.closest("svg")) continue
    const type = el.getAttribute("type")?.trim().toLowerCase()
    if (type && type !== "text/css") continue
    const text = sheets.get(el) ?? (el.localName === "style" ? el.textContent : null)
    if (!text || !/@font-face\b/i.test(text)) continue
    const map = sources.get(el)
    const root = map?.root.url ?? document.baseURI
    try {
      const found = parseFontFaces(text, {
        media: el.getAttribute("media") ?? "",
        baseURL: (offset) =>
          map?.spans.find((span) => span.start <= offset && offset < span.end)?.sheet.url ?? root,
        limit: 128 - rules.length,
      })
      for (const rule of found)
        if (rule.supports.every((query) => document.defaultView?.CSS?.supports(query))) rules.push(rule)
    } catch (error) {
      errors.push({ url: root, message: error instanceof Error ? error.message : String(error) })
    }
  }
  const catalog = new FontCatalog(rules, {
    fetch,
    local: bundledFace,
    signal,
    maxDecodedBytes: Math.min(maxBytes, 32 * 1024 * 1024),
  })
  await catalog.ready
  const seen = new Set<string>()
  for (const failure of catalog.errors)
    if (!seen.has(failure.url)) {
      errors.push(failure)
      seen.add(failure.url)
    }
  return { document, catalog, ids: new Map(catalog.faces.map((face, i) => [face, i])) }
}

function active(fonts: LoadedFonts, viewport: Viewport, medium: "print" | "screen") {
  const eligible = new Set(
    fonts.catalog.faces.filter((face) =>
      face.rule.media.every(
        (media) => !media.trim() || matchesMedia(media, viewport, fonts.document, medium),
      ),
    ),
  )
  return (face: Face) => eligible.has(face)
}

/** Match once per computed font stack and snapshot, including print-only rules. */
export function webFontMatcher(fonts: LoadedFonts, viewport: Viewport, medium: "print" | "screen") {
  const include = active(fonts, viewport, medium)
  const names = new Set(fonts.catalog.faces.filter(include).map((f) => f.rule.family.toLowerCase()))
  const cache = new Map<string, WebFont[]>()
  return (family: string, style: Style) => {
    if (!names.has(family)) return []
    const query = {
      families: [family],
      style: style["font-style"],
      weight: style["font-weight"],
      stretch: style["font-stretch"],
    }
    const key = JSON.stringify(query)
    const cached = cache.get(key)
    if (cached) return cached
    const matches: WebFont[] = []
    for (const face of fonts.catalog.match(query, undefined, include)) {
      if (!face.font) continue
      const ranges = face.rule.ranges
      const all = ranges.length === 1 && ranges[0][0] === 0 && ranges[0][1] === 0x10ffff
      matches.push({
        id: "@web:" + fonts.ids.get(face),
        data: face.font.data,
        unicodeRanges: all ? undefined : ranges,
      })
    }
    cache.set(key, matches)
    return matches
  }
}

const documents = new WeakMap<Document, LoadedFonts | undefined>()
function selected(document: Document, cssFont?: string, text = " ") {
  const fonts = documents.get(document)
  if (!fonts) {
    if (cssFont !== undefined) requireFontLoading().parseFontQuery(cssFont)
    return []
  }
  const window = document.defaultView!
  const include = active(fonts, { width: window.innerWidth, height: window.innerHeight }, "screen")
  return cssFont === undefined
    ? fonts.catalog.faces.filter(include)
    : fonts.catalog.match(cssFont, text, include)
}
function metadata(document: Document, face: Face) {
  const { family, style, weight, stretch, display, unicodeRange } = face.rule
  return {
    id: documents.get(document)!.ids.get(face)!,
    family,
    style,
    weight,
    stretch,
    display,
    unicodeRange,
    status: face.status,
  }
}
function loaded<T>(document: Document, face: Face, value: T) {
  if (face.error) throw new document.defaultView!.DOMException(face.error.message, "NetworkError")
  return value
}

/** Only scalar metadata crosses the guest script boundary. */
export function fontList(document: Document, cssFont?: string, text?: string) {
  return selected(document, cssFont, text).map((face) => {
    const info = metadata(document, face)
    return cssFont === undefined ? info : loaded(document, face, info)
  })
}

export function installDocumentFonts(document: Document, fonts?: LoadedFonts) {
  const installed = documents.has(document)
  documents.set(document, fonts)
  if (installed) return
  const publicFaces = new WeakMap<Face, object>()
  function view(face: Face) {
    const prior = publicFaces.get(face)
    if (prior) return prior
    let promise: Promise<object> | undefined
    const result = Object.freeze({
      ...metadata(document, face),
      get loaded(): Promise<object> {
        return (promise ??= Promise.resolve().then(() => loaded(document, face, result)))
      },
      load(): Promise<object> {
        return this.loaded
      },
    })
    publicFaces.set(face, result)
    return result
  }
  class DocumentFonts extends document.defaultView!.EventTarget {
    readonly ready = Promise.resolve(this)
    get status() {
      return "loaded"
    }
    get size() {
      return selected(document).length
    }
    check(font: string, text = " ") {
      return selected(document, String(font), String(text)).every((face) => face.status === "loaded")
    }
    async load(font: string, text = " ") {
      return selected(document, String(font), String(text)).map((face) => loaded(document, face, view(face)))
    }
    values() {
      return selected(document).map(view).values()
    }
    keys() {
      return this.values()
    }
    entries() {
      return selected(document)
        .map((face) => [view(face), view(face)])
        .values()
    }
    [Symbol.iterator]() {
      return this.values()
    }
    has(face: object) {
      return selected(document).some((item) => view(item) === face)
    }
    forEach(callback: (value: object, key: object, set: this) => void, thisArg?: unknown) {
      for (const face of this) callback.call(thisArg, face, face, this)
    }
  }
  Object.defineProperty(document, "fonts", { configurable: true, value: new DocumentFonts() })
}
