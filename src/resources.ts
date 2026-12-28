import { loadDocumentFonts, requireFontLoading, type LoadedFonts } from "./font-loading.js"
import { Vector, requireSVG } from "./vector.js"
import { constants } from "node:fs"
import { open, realpath } from "node:fs/promises"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { CookieJar } from "jsdom"
import { loadImage } from "@napi-rs/canvas"
import type { ImageAsset } from "./types.js"
import { classicScript, type ScriptSource } from "./script-options.js"
import { cssImports, type Sheet, type SheetSourceMap } from "./resource-css.js"
import { prepareImage } from "./resource-image.js"
import type { AssetError, ResourceOptions } from "./resource-options.js"

export type { AssetError, ResourceOptions } from "./resource-options.js"

interface LoadOptions {
  method?: string
  body?: URLSearchParams
  signal?: AbortSignal
  referrer?: string
}

interface Resource {
  bytes: Uint8Array
  url: string
  status: number
  contentType: string
}

interface Assets {
  fonts?: LoadedFonts
  sheetSources?: Map<Element, SheetSourceMap>
  sheets: Map<Element, string>
  images: Map<Element, ImageAsset>
  errors: AssetError[]
}

const fileTypes: Record<string, string> = {
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".js": "text/javascript",
  ".txt": "text/plain",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
}

const redirects = new Set([301, 302, 303, 307, 308])
const isHttp = (url: URL) => url.protocol === "http:" || url.protocol === "https:"

function checkSize(size: number, limit: number) {
  if (size > limit) throw new RangeError(`Resource exceeds ${limit} bytes`)
}

// A transport can ignore AbortSignal, or return a stream whose reads never finish.
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    if (signal.aborted) cancel()
    else signal.addEventListener("abort", cancel, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel))
  })
}

// Reserve as chunks arrive so concurrent requests share a single memory budget.
type Charge = (bytes: number) => void

function discard(response: Response) {
  void response.body?.cancel().catch(() => {})
}

async function readBody(
  response: Response,
  limit: number,
  signal: AbortSignal,
  charge?: Charge,
): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  try {
    checkSize(Number(response.headers.get("content-length")), limit)
    let size = 0
    const chunks: Uint8Array[] = []
    for (;;) {
      const { done, value } = await abortable(reader.read(), signal)
      if (done) return Buffer.concat(chunks, size)
      size += value.byteLength
      checkSize(size, limit)
      charge?.(value.byteLength)
      chunks.push(value)
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

async function readFile(
  url: URL,
  root: string,
  limit: number,
  signal: AbortSignal,
  charge?: Charge,
): Promise<Resource> {
  const directory = await realpath(root)
  const path = await realpath(fileURLToPath(url))
  const local = relative(directory, path)
  if (local === ".." || local.startsWith(".." + sep) || isAbsolute(local)) {
    throw new Error("File is outside fileRoot")
  }
  signal.throwIfAborted()
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw new Error("Expected a regular file")
    checkSize(stat.size, limit)
    charge?.(stat.size)
    // Bound reads even if another writer extends the file while it is open.
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    const contentType = fileTypes[extname(path).toLowerCase()] ?? "text/html; charset=utf-8"
    return { bytes: bytes.subarray(0, offset), url: url.href, status: 200, contentType }
  } finally {
    await file.close()
  }
}

interface Asset {
  elements: Element[]
  kind: "sheet" | "image" | "svg" | "script"
  url: string
  error?: string
}

export class Resources {
  readonly jar = new CookieJar()
  readonly #options: ResourceOptions

  constructor(
    options: ResourceOptions = {},
    readonly svg = false,
  ) {
    if (svg) requireSVG()
    if (options.fontLoading) requireFontLoading()
    const { timeout, maxBytes, maxAssets, maxAssetBytes, subresources, fileRoot } = options
    for (const [name, value] of Object.entries({ timeout, maxBytes, maxAssets, maxAssetBytes })) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0 || value > 0x7fffffff)) {
        throw new RangeError(`${name} must be an integer from 1 to 2147483647`)
      }
    }
    if (fileRoot !== undefined && !fileRoot.trim()) throw new TypeError("Expected a non-empty fileRoot")
    if (subresources !== undefined && !["none", "same-origin", "all"].includes(subresources)) {
      throw new TypeError("Expected subresources to be none, same-origin or all")
    }
    this.#options = { ...options, fileRoot: fileRoot && resolve(fileRoot) }
  }

  async load(url: URL, init: LoadOptions = {}): Promise<Resource> {
    return this.#request(url, init)
  }

  #allowAsset(url: URL, page: URL) {
    if (url.protocol === "file:" && page.protocol !== "file:") {
      throw new Error("Only a local page can reference a file")
    }
    if (url.protocol === "data:" || this.#options.subresources === "all") return
    if (url.protocol === "file:" && page.protocol === "file:") return
    if (!isHttp(url) || url.origin !== page.origin) throw new Error("Cross-origin resource blocked")
  }

  async #request(start: URL, init: LoadOptions, page?: URL, charge?: Charge): Promise<Resource> {
    const { timeout = 15000, maxBytes = 8 * 1024 * 1024, fileRoot } = this.#options
    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort(new DOMException(`Request timed out after ${timeout} ms`, "TimeoutError"))
    }, timeout)
    const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal
    try {
      signal.throwIfAborted()
      let url = new URL(start)
      let method = init.method?.toUpperCase() ?? "GET"
      let body = init.body
      if (method !== "GET" && method !== "POST") throw new Error("Expected GET or POST")
      if (page) this.#allowAsset(url, page)
      if (url.protocol === "file:") {
        if (!fileRoot) throw new Error("Set fileRoot to load a local file")
        if (init.referrer && new URL(init.referrer).protocol !== "file:") {
          throw new Error("Only a local page can navigate to a file")
        }
        if (method !== "GET") throw new Error("Local files support GET")
        return await abortable(readFile(url, fileRoot, maxBytes, signal, charge), signal)
      }
      if (url.protocol === "data:") {
        if (method !== "GET") throw new Error("Data URLs support GET")
        // A byte occupies at most three characters as a percent escape.
        checkSize(url.href.length, maxBytes * 3 + 4096)
        const response = await fetch(url, { signal })
        const bytes = await readBody(response, maxBytes, signal, charge)
        return { bytes, url: url.href, status: 200, contentType: response.headers.get("content-type") ?? "" }
      }

      for (let hop = 0; ; hop++) {
        signal.throwIfAborted()
        if (!isHttp(url)) throw new Error(`Unsupported protocol ${url.protocol}`)
        if (url.username || url.password) throw new Error("Expected a URL without credentials")
        if (page) this.#allowAsset(url, page)
        const headers = new Headers()
        const cookie = this.jar.getCookieStringSync(url.href)
        if (cookie) headers.set("cookie", cookie)
        const transport = this.#options.fetch ?? fetch
        const pending = Promise.resolve(transport(url, { method, body, headers, redirect: "manual", signal }))
        let response: Response
        try {
          response = await abortable(pending, signal)
          signal.throwIfAborted()
        } catch (error) {
          // A custom transport can finish after navigation has moved on.
          void pending.then(discard, () => {})
          throw error
        }
        for (const value of response.headers.getSetCookie()) {
          this.jar.setCookieSync(value, url.href, { ignoreError: true })
        }
        const location = response.headers.get("location")
        if (!redirects.has(response.status) || location === null) {
          const bytes = await readBody(response, maxBytes, signal, charge)
          const contentType = response.headers.get("content-type") ?? "text/html"
          return { bytes, url: url.href, status: response.status, contentType }
        }
        discard(response)
        if (hop >= 10) throw new Error("Too many redirects")
        const next = new URL(location, url)
        if (!location.includes("#")) next.hash = url.hash
        url = next
        if (response.status === 303 || (method === "POST" && [301, 302].includes(response.status))) {
          method = "GET"
          body = undefined
        }
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async assets(
    document: Document,
    signal?: AbortSignal,
    scripts?: Map<Element, ScriptSource>,
  ): Promise<Assets> {
    signal?.throwIfAborted()
    const { maxAssets = 128, maxAssetBytes = 32 * 1024 * 1024, maxBytes = 8 * 1024 * 1024 } = this.#options
    const page = new URL(document.URL)
    const jobs = new Map<string, Asset>()
    const sheets = new Map<Element, string>()
    const sources = new Map<Element, Sheet>()
    const sheetSources = new Map<Element, SheetSourceMap>()
    const cache = new Map<string, Sheet>()
    const images = new Map<Element, ImageAsset>()
    const errors: AssetError[] = []
    const selector = "link[href], img[src], svg" + (scripts ? ", script[src]" : "")
    for (const element of document.querySelectorAll(selector)) {
      const kind =
        element.localName === "link"
          ? "sheet"
          : element.localName === "svg"
            ? "svg"
            : element.localName === "script"
              ? "script"
              : "image"
      if (kind === "script" && !classicScript(element)) continue
      if (kind === "sheet") {
        const rel = (element.getAttribute("rel") ?? "").toLowerCase().split(/\s+/)
        const type = element.getAttribute("type")?.trim().toLowerCase()
        if (type && type !== "text/css") continue
        if (!rel.includes("stylesheet") || rel.includes("alternate") || element.hasAttribute("disabled"))
          continue
      }
      if (element.parentElement?.closest("svg")) continue
      let url = "inline SVG"
      if (kind !== "svg") {
        if (this.#options.subresources === "none") continue
        const source = element.getAttribute(kind === "sheet" ? "href" : "src")?.trim()
        if (!source) continue
        try {
          url = new URL(source, document.baseURI).href
        } catch {
          errors.push({ url: source, message: "Invalid resource URL" })
          continue
        }
      }
      const key = kind === "svg" ? `svg:${jobs.size}` : `${kind}:${url}`
      const existing = jobs.get(key)
      if (existing) existing.elements.push(element)
      else if (jobs.size < maxAssets) jobs.set(key, { kind, elements: [element], url })
      else {
        errors.push({ url, message: `Page exceeds ${maxAssets} resources` })
        break
      }
    }

    let remaining = maxAssetBytes
    let pixels = 32 * 1024 * 1024
    const charge = (bytes: number) => {
      if (bytes > remaining) throw new Error("Page asset byte limit reached")
      remaining -= bytes
    }
    const download = async (url: string) => {
      if (remaining <= 0) throw new Error("Page asset byte limit reached")
      const resource = await this.#request(new URL(url), { signal }, page, charge)
      if (resource.status < 200 || resource.status >= 300) throw new Error(`HTTP ${resource.status}`)
      return resource
    }
    const downloadSheet = async (url: string) => {
      const resource = await download(url)
      const sheet = { url: resource.url, css: new TextDecoder().decode(resource.bytes) }
      cache.set(url, sheet)
      cache.set(resource.url, sheet)
      return sheet
    }
    const queue = jobs.values()
    const worker = async () => {
      for (const job of queue) {
        const { elements, kind, url } = job
        signal?.throwIfAborted()
        try {
          if (kind === "script") {
            const resource = await download(url)
            const source = { url: resource.url, code: new TextDecoder().decode(resource.bytes) }
            for (const element of elements) scripts!.set(element, source)
            continue
          }
          if (kind === "sheet") {
            const sheet = await downloadSheet(url)
            for (const element of elements) sources.set(element, sheet)
            continue
          }
          let bytes: Uint8Array
          if (kind === "svg") {
            bytes = Buffer.from(elements[0].outerHTML)
            checkSize(bytes.length, maxBytes)
            charge(bytes.byteLength)
          } else {
            bytes = (await download(url)).bytes
          }
          // Reserve decoded pixels before handing compressed input to the decoder.
          const prepared = prepareImage(bytes, document, kind === "svg" ? elements[0] : undefined)
          const { width, height } = prepared
          const area = width * height
          if (!(area > 0) || width > 16384 || height > 16384 || area > 16777216 || area > pixels) {
            throw new RangeError("Image exceeds pixel limit")
          }
          pixels -= area
          let image: ImageAsset
          if (this.svg && prepared.svg) {
            image = new Vector(new TextDecoder().decode(prepared.bytes), width, height)
            // Validate references and geometry now, keeping only the drawing
            // commands until an actual pixel consumer requests this artwork.
            image.picture(width, height)
          } else {
            const decoded = loadImage(prepared.bytes)
            image = signal ? await abortable(decoded, signal) : await decoded
          }
          for (const element of elements) images.set(element, image)
        } catch (error) {
          signal?.throwIfAborted()
          job.error = error instanceof Error ? error.message : String(error)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(jobs.size, 6) }, worker))
    for (const job of jobs.values()) {
      if (job.error !== undefined) errors.push({ url: job.url, message: job.error })
    }
    let fonts: LoadedFonts | undefined
    if (this.#options.subresources !== "none") {
      let requests = jobs.size
      const expand = cssImports(
        async (url) => {
          const cached = cache.get(url)
          if (cached) return cached
          if (++requests > maxAssets) throw new Error(`Page exceeds ${maxAssets} resources`)
          return downloadSheet(url)
        },
        errors,
        maxAssetBytes,
        signal,
        (element, source) => sheetSources.set(element, source),
      )
      for (const element of document.querySelectorAll("style, link")) {
        if (element.hasAttribute("disabled")) continue
        const type = element.getAttribute("type")?.trim().toLowerCase()
        if (type && type !== "text/css") continue
        const sheet = sources.get(element)
        if (sheet) sheets.set(element, await expand(sheet, [], element))
        else if (element.localName === "style" && /@import/i.test(element.textContent ?? "")) {
          sheets.set(
            element,
            await expand({ url: document.baseURI, css: element.textContent ?? "" }, [], element),
          )
        }
      }
      if (this.#options.fontLoading) {
        fonts = await loadDocumentFonts(
          document,
          sheets,
          sheetSources,
          errors,
          async (url) => {
            if (++requests > maxAssets) throw new Error(`Page exceeds ${maxAssets} resources`)
            return (await download(url)).bytes
          },
          maxAssetBytes,
          signal,
        )
      }
    }
    signal?.throwIfAborted()
    const result: Assets = { sheets, images, errors }
    if (sheetSources.size) result.sheetSources = sheetSources
    if (fonts) result.fonts = fonts
    return result
  }
}
