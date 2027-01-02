/// <reference lib="esnext.disposable" preserve="true" />
import type { StorageAreas } from "./storage.js"
import { JSDOM, VirtualConsole } from "jsdom"
import {
  scriptOptions,
  type JavaScriptOptions,
  type ScriptError,
  type ScriptSource,
  type ConsoleMessage,
} from "./script-options.js"
import { printPDF, previewSheets } from "./pdf.js"
import { inspect } from "./inspect.js"
import type { Inspection, InspectOptions } from "./inspect-types.js"
import { activate, fill } from "./interaction.js"
import { Resources } from "./resources.js"
import { dimensions, View } from "./view.js"
import type { AssetError, ResourceOptions } from "./resource-options.js"
import type {
  AnimationHandle,
  Rect,
  Viewport,
  ScreenshotOptions,
  PixelFrame,
  TextMatch,
  Renderer,
  PDFOptions,
  PrintPreviewOptions,
  PrintPreviewPage,
  TextLayoutOptions,
} from "./public.js"
import type { Style } from "./css-length.js"

export interface BrowserOptions extends ResourceOptions {
  viewport?: Viewport
  historyLimit?: number
  javaScript?: boolean | JavaScriptOptions
  renderer?: Renderer
  /** Enable the compositor, SVG engine and animation timeline as a group. */
  graphics?: boolean
  /** Enable filters, CSS font loading and fragmentation together. */
  advancedRendering?: boolean
  filters?: boolean
  fragmentation?: boolean
  compositor?: boolean
  svg?: boolean
  animations?: boolean
  canvas?: boolean
  textLayout?: TextLayoutOptions
}
export interface NavigationOptions {
  signal?: AbortSignal
  replace?: boolean
}
export interface ContentOptions extends NavigationOptions {
  url?: string | URL
}
export interface Navigation {
  url: string
  status: number
  contentType: string
}
export interface Link {
  text: string
  href: string
}
interface Entry extends Navigation {
  source?: string
  view: View
  x: number
  y: number
}
interface Session {
  localStorage: StorageAreas
  viewport: Viewport
  resources: Resources
  historyLimit: number
  javaScript?: Required<JavaScriptOptions>
  renderer: Renderer
  filters: boolean
  fontLoading: boolean
  fragmentation: boolean
  compositor: boolean
  animations: boolean
  canvas: boolean
  textLayout?: TextLayoutOptions
  pages: Set<Page>
  closed: boolean
}
function session(options: BrowserOptions): Session {
  const { viewport = { width: 1280, height: 720 }, historyLimit = 32 } = options
  for (const name of [
    "canvas",
    "graphics",
    "compositor",
    "svg",
    "animations",
    "advancedRendering",
    "filters",
    "fontLoading",
    "fragmentation",
  ] as const)
    if (options[name] !== undefined && typeof options[name] !== "boolean")
      throw new TypeError("Expected " + name + " to be a boolean")
  const graphics = options.graphics ?? false
  const advanced = options.advancedRendering ?? false
  const fontLoading = options.fontLoading ?? advanced
  if (
    options.textLayout !== undefined &&
    options.textLayout !== "native" &&
    options.textLayout !== "text-layout-typescript" &&
    (!options.textLayout || typeof options.textLayout !== "object" || Array.isArray(options.textLayout))
  )
    throw new TypeError("Expected native, text-layout-typescript or font options")
  if (!Number.isSafeInteger(historyLimit) || historyLimit < 1)
    throw new RangeError("Expected a positive integer historyLimit")
  if (
    options.renderer !== undefined &&
    options.renderer !== "native" &&
    options.renderer !== "skia-typescript"
  )
    throw new TypeError("Expected renderer to be native or skia-typescript")
  return {
    javaScript: scriptOptions(options.javaScript),
    filters: options.filters ?? advanced,
    fontLoading,
    fragmentation: options.fragmentation ?? advanced,
    compositor: options.compositor ?? graphics,
    animations: options.animations ?? graphics,
    canvas: options.canvas ?? false,
    textLayout: options.textLayout,
    renderer: options.renderer ?? "native",
    viewport: dimensions(viewport),
    historyLimit,
    resources: new Resources({ ...options, fontLoading }, options.svg ?? graphics),
    localStorage: new Map(),
    pages: new Set(),
    closed: false,
  }
}
const sessions = new WeakMap<Browser, Session>()

export class Browser {
  constructor(options: BrowserOptions = {}) {
    sessions.set(this, session(options))
  }
  get pages(): readonly Page[] {
    return [...sessions.get(this)!.pages]
  }
  get closed() {
    return sessions.get(this)!.closed
  }
  newPage() {
    return new Page(this)
  }
  async open(url: URL | string, options?: NavigationOptions) {
    const page = this.newPage()
    try {
      await page.goto(url, options)
      return page
    } catch (error) {
      page.close()
      throw error
    }
  }
  close() {
    const context = sessions.get(this)!
    context.closed = true
    for (const page of context.pages) page.close()
    context.localStorage.clear()
  }
  [Symbol.dispose]() {
    this.close()
  }
}

function blank() {
  return { images: new Map(), sheets: new Map(), errors: [] }
}

function createDOM(input: string | Uint8Array, url: string, contentType: string, resources: Resources) {
  const options = {
    url,
    cookieJar: resources.jar,
    virtualConsole: new VirtualConsole(),
    pretendToBeVisual: true,
  }
  const mime = contentType.split(";")[0].trim().toLowerCase()
  if (mime === "text/html" || !mime || mime === "application/xhtml+xml") {
    return new JSDOM(input, { ...options, contentType: contentType || "text/html" })
  }
  const dom = new JSDOM("<!doctype html><body>", options)
  const { document } = dom.window
  if (mime.startsWith("text/") || mime === "application/json" || mime.endsWith("+json")) {
    const pre = document.createElement("pre")
    pre.style.whiteSpace = "pre-wrap"
    const charset = /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType)?.[1]
    pre.textContent = typeof input === "string" ? input : new TextDecoder(charset).decode(input)
    document.body.append(pre)
  } else if (mime.startsWith("image/") && typeof input !== "string") {
    const img = document.createElement("img")
    img.src = "data:" + mime + ";base64," + Buffer.from(input).toString("base64")
    document.body.append(img)
  } else {
    dom.window.close()
    throw new TypeError("Unsupported document type " + mime)
  }
  return dom
}

export class Page {
  readonly #session: Session
  readonly #sessionStorage: StorageAreas = new Map()
  readonly #standalone: boolean
  #history: Entry[] = []
  #index = 0
  #initial = true
  #pending?: AbortController
  #viewport: Viewport
  #closed = false

  constructor(options: BrowserOptions | Browser = {}) {
    const context = options instanceof Browser ? sessions.get(options)! : session(options)
    if (context.closed) throw new Error("Browser is closed")
    this.#standalone = !(options instanceof Browser)
    this.#session = context
    this.#viewport = context.viewport
    context.pages.add(this)
  }

  get closed() {
    return this.#closed
  }
  get #active() {
    if (this.#closed) throw new Error("Page is closed")
    return this.#history[this.#index]
  }
  get #entry() {
    const active = this.#active
    if (active) return active
    // Opening a URL or setting content usually replaces the initial blank page
    // before any caller needs its DOM.
    const dom = createDOM("<!doctype html>", "about:blank", "text/html", this.#session.resources)
    this.#history.push({
      url: "about:blank",
      status: 200,
      contentType: "text/html",
      view: new View(dom, this.#viewport, blank(), this.#session, this.#sessionStorage),
      x: 0,
      y: 0,
    })
    return this.#history[0]
  }
  get #view() {
    return this.#entry.view
  }
  get url() {
    return this.#active?.url ?? "about:blank"
  }
  get status() {
    return this.#active?.status ?? 200
  }
  get title() {
    return this.document.title
  }
  get document(): Document {
    return this.#view.document
  }
  get viewport(): Viewport {
    return { ...this.#viewport }
  }
  get documentSize(): Viewport {
    return { ...this.#view.current.size }
  }
  get scrollPosition() {
    const view = this.#view
    void view.current
    return { x: view.x, y: view.y }
  }
  get errors(): readonly AssetError[] {
    return this.#view.assets.errors.map((error) => ({ ...error }))
  }
  get scriptErrors(): readonly ScriptError[] {
    return this.#view.scripts?.errors.map((error) => ({ ...error })) ?? []
  }
  get consoleMessages(): readonly ConsoleMessage[] {
    return this.#view.scripts?.messages.map((entry) => ({ ...entry })) ?? []
  }
  async evaluate<T = unknown>(source: string): Promise<T> {
    const view = this.#view
    const options = this.#session.javaScript
    if (!options) throw new Error("Enable javaScript to evaluate page code")
    if (typeof source !== "string") throw new TypeError("Expected JavaScript source text")
    const scripts = await view.enableScripts(options)
    if (view !== this.#view) throw new Error("Document navigated")
    return (await scripts.evaluate(source)) as T
  }
  get canGoBack() {
    return this.#index > 0
  }
  get canGoForward() {
    return this.#index + 1 < this.#history.length
  }
  get history(): readonly string[] {
    return this.#initial && !this.#closed ? ["about:blank"] : this.#history.map((e) => e.url)
  }

  #info(): Navigation {
    const { url, status, contentType } = this.#entry
    return { url, status, contentType }
  }
  #save() {
    const entry = this.#active
    if (!entry) return
    entry.view.clearCapture()
    entry.x = entry.view.x
    entry.y = entry.view.y
  }
  #commit(entry: Entry, replace = false) {
    this.#save()
    if (this.#active && this.#active.view !== entry.view) this.#active.view.scripts?.setActive(false)
    const start = this.#index + (replace || this.#initial ? 0 : 1)
    const drop = this.#history.splice(start, replace && !this.#initial ? 1 : this.#history.length, entry)
    this.#initial = false
    this.#index = start
    if (this.#history.length > this.#session.historyLimit) {
      drop.push(this.#history.shift()!)
      this.#index--
    }
    const keep = new Set(this.#history.map((e) => e.view))
    for (const old of drop) if (!keep.has(old.view)) old.view.close()
  }
  #start(external?: AbortSignal) {
    if (this.#closed) throw new Error("Page is closed")
    external?.throwIfAborted()
    this.stop()
    this.#pending = new AbortController()
    return external ? AbortSignal.any([external, this.#pending.signal]) : this.#pending.signal
  }
  stop() {
    this.#pending?.abort(new DOMException("Navigation interrupted", "AbortError"))
    this.#pending = undefined
  }

  async #load(
    url: URL,
    options: NavigationOptions,
    source?: string,
    body?: URLSearchParams,
    referrer?: string,
  ): Promise<Navigation> {
    const signal = this.#start(options.signal)
    const resources = this.#session.resources
    const result =
      source !== undefined || url.href === "about:blank"
        ? { bytes: source ?? "<!doctype html>", url: url.href, status: 200, contentType: "text/html" }
        : await resources.load(url, { method: body ? "POST" : "GET", body, referrer, signal })
    signal.throwIfAborted()
    const dom = createDOM(result.bytes, result.url, result.contentType, resources)
    let view: View | undefined
    try {
      const options = this.#session.javaScript
      const sources = options ? new Map<Element, ScriptSource>() : undefined
      const assets = await resources.assets(dom.window.document, signal, sources)
      signal.throwIfAborted()
      view = new View(dom, this.#viewport, assets, this.#session, this.#sessionStorage)
      if (options && sources) {
        const scripts = await view.enableScripts(options)
        signal.throwIfAborted()
        scripts.load(sources, signal)
        signal.throwIfAborted()
      }
      const hash = new URL(result.url).hash
      if (hash) view.fragment(hash)
    } catch (error) {
      if (view) view.close()
      else dom.window.close()
      throw error
    }
    this.#commit(
      {
        url: result.url,
        status: result.status,
        contentType: result.contentType,
        view,
        source,
        x: view.x,
        y: view.y,
      },
      options.replace,
    )
    return this.#info()
  }
  async setContent(html: string, options: ContentOptions = {}): Promise<Navigation> {
    return this.#load(new URL(options.url ?? "about:blank"), options, html)
  }
  async goto(target: URL | string, options: NavigationOptions = {}): Promise<Navigation> {
    return this.#navigate(new URL(target, this.#active?.view.document.baseURI ?? "about:blank"), options)
  }
  async #navigate(url: URL, options: NavigationOptions, body?: URLSearchParams, referrer?: string) {
    const current = new URL(this.url)
    if (
      !body &&
      url.href.split("#")[0] === current.href.split("#")[0] &&
      (url.href.includes("#") || current.hash)
    ) {
      this.#start(options.signal)
      const view = this.#view
      if (url.href !== this.url) this.#commit({ ...this.#entry, url: url.href }, options.replace)
      this.#hash(view, url.href)
      view.fragment(url.hash)
      return this.#info()
    }
    return this.#load(url, options, undefined, body, referrer)
  }
  #hash(view: View, url: string) {
    const oldURL = view.document.URL
    if (oldURL === url) return
    view.dom.reconfigure({ url })
    view.invalidate()
    const window = view.dom.window
    window.dispatchEvent(new window.HashChangeEvent("hashchange", { oldURL, newURL: url }))
  }
  #traverse(offset: number) {
    this.#save()
    const target = this.#history[this.#index + offset]
    if (!target) return null
    this.stop()
    if (this.#view !== target.view) {
      this.#view.scripts?.setActive(false)
      target.view.scripts?.setActive(true)
    }
    this.#index += offset
    this.#hash(target.view, target.url)
    target.view.resize(this.#viewport)
    target.view.scroll(target.x, target.y)
    return this.#info()
  }
  back() {
    return this.#traverse(-1)
  }
  forward() {
    return this.#traverse(1)
  }
  async reload(options: Pick<NavigationOptions, "signal"> = {}) {
    return this.#load(new URL(this.url), { ...options, replace: true }, this.#entry.source)
  }
  async refreshAssets(options: Pick<NavigationOptions, "signal"> = {}) {
    const view = this.#view
    const signal = this.#start(options.signal)
    const assets = await this.#session.resources.assets(view.document, signal)
    signal.throwIfAborted()
    view.observer.takeRecords()
    view.replaceAssets(assets)
  }
  resize(viewport: Viewport) {
    const view = this.#view
    this.#viewport = dimensions(viewport)
    view.resize(this.#viewport)
    view.scroll(view.x, view.y)
  }
  scrollTo(x: number, y: number) {
    this.#view.scroll(x, y)
  }
  scrollIntoView(target: string | Element) {
    const rect = this.boundingBox(target)
    if (!rect) return false
    const left = this.#view.x
    const right = rect.x + rect.width - this.#viewport.width
    this.scrollTo(rect.x < left ? rect.x : Math.max(left, Math.min(rect.x, right)), rect.y)
    return true
  }
  content() {
    return this.#view.dom.serialize()
  }
  query(selector: string) {
    return this.document.querySelector(selector)
  }
  queryAll(selector: string) {
    return Array.from(this.document.querySelectorAll(selector))
  }
  #element(target: string | Element) {
    const el = typeof target === "string" ? this.query(target) : target
    if (!el) throw new Error("No element matches " + target)
    if (el.ownerDocument !== this.document || !el.isConnected)
      throw new Error("Element is outside the current document")
    return el
  }
  inspect(target: string | Element, options?: InspectOptions): Inspection {
    return inspect(this.#view, this.#element(target), options)
  }
  style(target: string | Element): Style {
    return { ...this.#view.current.styles.get(this.#element(target))! }
  }
  boundingBox(target: string | Element): Rect | null {
    const element = typeof target === "string" ? this.query(target) : this.#element(target)
    return element ? this.#view.rect(element) : null
  }
  hitTest(x: number, y: number) {
    return this.#view.hit(x, y)
  }
  /** Elements under a viewport point in front-to-back order, as in document.elementsFromPoint(). */
  hitTestAll(x: number, y: number): Element[] {
    return this.#view.hitAll(x, y)
  }
  text(target?: string | Element) {
    return this.#view.text(target === undefined ? this.document.documentElement : this.#element(target))
  }
  links(): Link[] {
    return Array.from(this.document.links, (a) => ({
      text: a.textContent.trim() || a.getAttribute("aria-label") || a.querySelector("img")?.alt || "",
      href: a.href,
    }))
  }
  find(text: string): TextMatch[] {
    return this.#view.find(text)
  }
  /** The document animation clock, in milliseconds. */
  get currentTime() {
    return this.#view.animations?.currentTime ?? 0
  }
  seek(timeMs: number) {
    this.#view.seek(timeMs)
  }
  animate(
    target: string | Element,
    frames: Keyframe[] | PropertyIndexedKeyframes,
    options?: number | KeyframeAnimationOptions,
  ): AnimationHandle {
    return this.#view.animate(this.#element(target), frames, options)
  }
  getAnimations(target?: string | Element): AnimationHandle[] {
    return this.#view.getAnimations(target === undefined ? undefined : this.#element(target))
  }
  async pdf(options: PDFOptions = {}): Promise<Uint8Array> {
    if (options.time !== undefined) this.seek(options.time)
    return printPDF(this.#view, options)
  }

  /** Lay out once, then render each selected sheet as the caller advances. */
  printPreview(options: PrintPreviewOptions = {}): IterableIterator<PrintPreviewPage> {
    if (options.time !== undefined) this.seek(options.time)
    return previewSheets(this.#view, { ...options, renderer: options.renderer ?? this.#session.renderer })
  }

  #captureOptions(options?: ScreenshotOptions) {
    if (options?.time !== undefined) this.seek(options.time)
    return { ...options, renderer: options?.renderer ?? this.#session.renderer }
  }

  screenshot(options?: ScreenshotOptions): Uint8Array {
    return this.#view.capture("png", this.#captureOptions(options))
  }

  /** Render directly into RGBA8 pixels for video encoders and image processing. */
  captureFrame(options?: ScreenshotOptions): PixelFrame {
    return this.#view.capture("rgba", this.#captureOptions(options))
  }

  fill(target: string | Element, value: string) {
    fill(this.#view, this.#element(target), value)
  }
  async #activate(
    element: Element,
    submit: boolean,
    options: NavigationOptions,
    point?: { x: number; y: number },
  ) {
    options.signal?.throwIfAborted()
    const view = this.#view
    const destination = activate(view, element, submit, point)
    if (destination && this.#view === view)
      return this.#navigate(destination.url, options, destination.body, this.url)
    return null
  }
  async click(target: string | Element, options: NavigationOptions = {}) {
    const element = this.#element(target)
    if (!this.boundingBox(element) || this.style(element).visibility !== "visible")
      throw new Error("Element is hidden")
    return this.#activate(element, false, options)
  }
  async clickAt(x: number, y: number, options: NavigationOptions = {}) {
    const element = this.hitTest(x, y)
    return element ? this.#activate(element, false, options, { x, y }) : null
  }
  async submit(target: string | Element, options: NavigationOptions = {}) {
    return this.#activate(this.#element(target), true, options)
  }

  close() {
    if (this.#closed) return
    this.stop()
    this.#closed = true
    for (const entry of this.#history) entry.view.close()
    this.#history = []
    this.#session.pages.delete(this)
    this.#sessionStorage.clear()
    if (this.#standalone) this.#session.localStorage.clear()
  }
  [Symbol.dispose]() {
    this.close()
  }
}

export async function render(
  html: string,
  options: BrowserOptions & ContentOptions & ScreenshotOptions = {},
): Promise<Uint8Array> {
  const page = new Page({
    ...options,
    animations: options.animations ?? (options.time !== undefined ? true : undefined),
  })
  try {
    await page.setContent(html, options)
    return page.screenshot(options)
  } finally {
    page.close()
  }
}

export async function renderPDF(
  html: string,
  options: BrowserOptions & ContentOptions & PDFOptions = {},
): Promise<Uint8Array> {
  const page = new Page({
    ...options,
    animations: options.animations ?? (options.time !== undefined ? true : undefined),
  })
  try {
    await page.setContent(html, options)
    return await page.pdf(options)
  } finally {
    page.close()
  }
}
