import { DocumentStorage, type StorageAreas } from "./storage.js"
import { createFragmentation, type Fragmentation } from "./fragmentation.js"
import { installDocumentFonts } from "./font-loading.js"
import { bindVector } from "./vector.js"
import {
  createCompositor,
  project,
  visualBox,
  mapped,
  type Matrix,
  type TransformResolver,
} from "./compositor.js"
import { PageAnimations } from "./animations.js"
import type { AnimationHandle } from "./public.js"
import { canvasVersion, installCanvas } from "./dom-canvas.js"
import { TextProfile } from "./text-layout.js"
import type { Scripts } from "./scripts.js"
import type { JavaScriptOptions } from "./script-options.js"
import { installControlTracking } from "./control-changes.js"
import { hitTest } from "./hit.js"
import { clips } from "./stacking.js"
import { installStyle } from "./dom-style.js"
import { auto, bounds, clamp, isReplaced } from "./geometry.js"
import { Layout } from "./layout.js"
import { stickyLayers } from "./sticky.js"
import { TextIndex } from "./text-index.js"
import { paint, paintPixels } from "./paint.js"
import { computeStyles, installMedia, length, type Style } from "./style.js"
import type { Box, TextRun, Viewport } from "./types.js"
import type { Resources } from "./resources.js"
import type { JSDOM } from "jsdom"

import type { PixelFrame, ScreenshotOptions, TextMatch, TextLayoutOptions } from "./public.js"
export function dimensions(viewport: Viewport): Viewport {
  const { width, height } = viewport
  if (![width, height].every((v) => Number.isInteger(v) && v > 0 && v <= 32768))
    throw new RangeError("Viewport width and height must be integers from 1 to 32768")
  return { width, height }
}

type Assets = Awaited<ReturnType<Resources["assets"]>>
interface Snapshot {
  root: Box
  boxes: Map<Element, Box[]>
  styles: Map<Element, Style>
  fixed: Set<Element>
  size: Viewport
  contentHeight: number
  text: TextRun[]
  sticky?: ReturnType<typeof stickyLayers>
  index?: TextIndex
  canvases?: Element[]
  capture?: {
    full: boolean
    scale: number
    background: string
    renderer: string
    scrollX: number
    scrollY: number
    versions?: number[]
    png: Uint8Array
  }
}

function snapshot(
  document: Document,
  viewport: Viewport,
  assets: Assets,
  profile?: TextProfile,
  transformFor?: TransformResolver,
  animations?: PageAnimations,
  fragmentation?: Fragmentation,
  filters = false,
  medium: "print" | "screen" = "screen",
): Snapshot {
  const boxes = new Map<Element, Box[]>(),
    fixed = new Set<Element>(),
    text: TextRun[] = []
  let canvases: Element[] | undefined
  let hasSticky = false
  const size = { width: viewport.width, height: 0 }
  // A script can detach the document element and later put it back. Paint
  // just the canvas background while the DOM has no renderable root.
  if (!document.documentElement) {
    const rect = { x: 0, y: 0, ...viewport }
    const root: Box = {
      kind: "box",
      element: document.createElement("html"),
      style: { display: "none" },
      ...rect,
      content: rect,
      children: [],
    }
    return { root, boxes, styles: new Map(), fixed, size: { ...viewport }, contentHeight: 0, text }
  }
  const styles = computeStyles(document, viewport, assets.sheets, undefined, medium)
  animations?.apply(styles, assets.sheets, viewport, medium)
  profile?.bind(styles, assets.fonts, viewport, medium)
  const root = new Layout(
    viewport,
    styles,
    assets.images,
    undefined,
    transformFor,
    fragmentation,
    filters,
  ).render(document.documentElement)
  function visit(node: Box | TextRun, anchored = false, clipX = false, clipY = false, parent?: Matrix) {
    if (node.style.display === "none") return
    const world = transformFor ? project(node, parent) : undefined
    const rect = visualBox(node)
    anchored ||= node.kind === "box" && node.style.position === "fixed" && !node.fixedToAncestor
    if (!anchored) {
      if (!clipX)
        size.width = Math.max(
          size.width,
          Math.ceil(world ? Math.max(node.x + node.width, rect.x + rect.width) - 1e-9 : node.x + node.width),
        )
      if (!clipY)
        size.height = Math.max(
          size.height,
          Math.ceil(
            world ? Math.max(node.y + node.height, rect.y + rect.height) - 1e-9 : node.y + node.height,
          ),
        )
    }
    if (node.kind === "text") {
      if (node.style.visibility === "visible") text.push(node)
      return
    }
    if (node.image) bindVector(node, styles, assets.errors)
    if (node.style.position === "sticky") hasSticky = true
    if (node.element.localName === "canvas") (canvases ??= []).push(node.element)
    if (anchored) fixed.add(node.element)
    const entries = boxes.get(node.element) ?? []
    entries.push(node)
    boxes.set(node.element, entries)
    if (node.children.length) {
      const maskX = clipX || clips(node, "x"),
        maskY = clipY || clips(node, "y")
      if (node.lineExtent && !anchored) {
        const extent = mapped(node, { x: node.content.x, y: node.content.y, ...node.lineExtent })
        if (!maskX) size.width = Math.max(size.width, Math.ceil(extent.x + extent.width))
        if (!maskY) size.height = Math.max(size.height, Math.ceil(extent.y + extent.height))
      }
      for (const child of node.children) visit(child, anchored, maskX, maskY, world)
    }
  }
  visit(root)
  // Keep the actual content extent for print. Unused viewport space would add blank sheets.
  const contentHeight = size.height
  size.height = Math.max(contentHeight, viewport.height)
  const sticky = hasSticky && medium === "screen" ? stickyLayers(root, viewport, transformFor) : undefined
  // Preserve line breaks in normal flow, even if later scrolling covers text.
  const index = sticky ? new TextIndex(text, true) : undefined
  return { root, boxes, styles, fixed, size, contentHeight, text, canvases, sticky, index }
}

export class View {
  readonly dom: JSDOM
  readonly storage: DocumentStorage
  readonly observer: MutationObserver
  viewport: Viewport
  assets: Assets
  x = 0
  y = 0
  scripts?: Scripts
  #loading?: Promise<Scripts>
  #snapshot?: Snapshot
  readonly #profile?: TextProfile
  readonly animations?: PageAnimations
  readonly transformFor?: TransformResolver
  readonly fragmentation?: Fragmentation
  readonly filters: boolean
  readonly fontLoading: boolean
  fontGeneration = 0
  readonly canvasEnabled: boolean
  #closed = false
  #nextFrame = 0
  readonly #frames = new Map<number, FrameRequestCallback>()

  constructor(
    dom: JSDOM,
    viewport: Viewport,
    assets: Assets,
    options: {
      localStorage?: StorageAreas
      canvas?: boolean
      textLayout?: TextLayoutOptions
      compositor?: boolean
      animations?: boolean
      fontLoading?: boolean
      fragmentation?: boolean
      filters?: boolean
    } = {},
    sessionStorage: StorageAreas = new Map(),
  ) {
    this.filters = !!options.filters
    this.fontLoading = !!options.fontLoading
    if (options.fragmentation) this.fragmentation = createFragmentation()
    if (this.fontLoading || (options.textLayout && options.textLayout !== "native"))
      this.#profile = new TextProfile(options.textLayout ?? "native")
    this.dom = dom
    this.viewport = viewport
    this.assets = assets
    const window = dom.window
    const document = window.document
    this.storage = new DocumentStorage(window, options.localStorage ?? new Map(), sessionStorage)
    if (this.fontLoading) installDocumentFonts(document, assets.fonts)
    const view = this
    if (options.compositor) this.transformFor = createCompositor()
    if (options.animations) {
      this.animations = new PageAnimations(document, () => this.invalidate())
      window.requestAnimationFrame = (callback: FrameRequestCallback) => {
        if (typeof callback !== "function") throw new TypeError("Expected an animation callback")
        this.#frames.set(++this.#nextFrame, callback)
        return this.#nextFrame
      }
      window.cancelAnimationFrame = (id: number) => {
        this.#frames.delete(id)
      }
      Object.defineProperty(window.performance, "now", {
        configurable: true,
        value: () => view.animations!.currentTime,
      })
      Object.defineProperties(window.Element.prototype, {
        animate: {
          configurable: true,
          writable: true,
          value(
            this: Element,
            frames: Keyframe[] | PropertyIndexedKeyframes,
            options?: number | KeyframeAnimationOptions,
          ) {
            return view.animate(this, frames, options)
          },
        },
        getAnimations: {
          configurable: true,
          writable: true,
          value(this: Element) {
            return view.getAnimations(this)
          },
        },
      })
      Object.defineProperties(document, {
        timeline: {
          configurable: true,
          value: {
            get currentTime() {
              return view.animations!.currentTime
            },
          },
        },
        getAnimations: { configurable: true, value: () => view.getAnimations() },
      })
    }
    this.canvasEnabled = !!options.canvas
    if (this.canvasEnabled) installCanvas(this)
    this.observer = new window.MutationObserver((records) => this.#changed(records))
    this.observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
    const invalidate = () => this.invalidate()
    installControlTracking(document.defaultView!, invalidate)
    for (const event of ["focusin", "focusout", "input", "change", "reset", "toggle"])
      document.addEventListener(event, invalidate, true)
    Object.defineProperties(window, {
      innerWidth: { configurable: true, get: () => view.viewport.width },
      innerHeight: { configurable: true, get: () => view.viewport.height },
      scrollX: { configurable: true, get: () => view.x },
      scrollY: { configurable: true, get: () => view.y },
      pageXOffset: { configurable: true, get: () => view.x },
      pageYOffset: { configurable: true, get: () => view.y },
    })
    installMedia(document.defaultView!, () => this.viewport)
    installStyle(this)
    const scroll = (x?: number | ScrollToOptions, y?: number) => {
      if (typeof x === "object") view.scroll(x.left ?? view.x, x.top ?? view.y)
      else view.scroll(x ?? 0, y ?? 0)
    }
    window.scrollTo = window.scroll = scroll
    window.Element.prototype.getBoundingClientRect = function (this: Element) {
      const { x, y, width, height } = view.rect(this, true) ?? { x: 0, y: 0, width: 0, height: 0 }
      return new window.DOMRect(x, y, width, height)
    }
    for (const [name, key] of [
      ["naturalWidth", "width"],
      ["naturalHeight", "height"],
    ] as const) {
      Object.defineProperty(window.HTMLImageElement.prototype, name, {
        configurable: true,
        get(this: HTMLImageElement) {
          view.#changed(view.observer.takeRecords())
          return view.assets.images.get(this)?.[key] ?? 0
        },
      })
    }
    for (const key of ["width", "height"] as const) {
      Object.defineProperty(window.HTMLImageElement.prototype, key, {
        configurable: true,
        get(this: HTMLImageElement) {
          return Math.round(
            view.current.boxes.get(this)?.[0]?.content[key] ?? view.assets.images.get(this)?.[key] ?? 0,
          )
        },
        set(this: HTMLImageElement, value: number) {
          this.setAttribute(key, String(value))
        },
      })
    }
    Object.defineProperties(window.HTMLImageElement.prototype, {
      complete: {
        configurable: true,
        get(this: HTMLImageElement) {
          return (
            !this.getAttribute("src") ||
            !!this.naturalWidth ||
            view.assets.errors.some((e) => e.url === this.src)
          )
        },
      },
      currentSrc: {
        configurable: true,
        get(this: HTMLImageElement) {
          return this.naturalWidth ? this.src : ""
        },
      },
    })
    window.Element.prototype.getClientRects = function (this: Element) {
      if (!this.isConnected) return Object.assign([], { item: () => null })
      const { boxes, fixed } = view.current
      const list = (boxes.get(this) ?? [])
        .map(visualBox)
        .map(
          (box) =>
            new window.DOMRect(
              box.x - (fixed.has(this) ? 0 : view.x),
              box.y - (fixed.has(this) ? 0 : view.y),
              box.width,
              box.height,
            ),
        )
      return Object.assign(list, { item: (index: number) => list[index] ?? null })
    }
    document.elementFromPoint = (x, y) => this.hit(x, y)
    document.elementsFromPoint = (x, y) => this.hitAll(+x, +y)
    for (const [key, dimension] of [
      ["offsetWidth", "width"],
      ["offsetHeight", "height"],
    ] as const) {
      Object.defineProperty(window.HTMLElement.prototype, key, {
        configurable: true,
        get(this: Element) {
          return Math.round(bounds(view.current.boxes.get(this) ?? [])?.[dimension] ?? 0)
        },
      })
    }
    for (const key of ["clientWidth", "clientHeight", "clientLeft", "clientTop"] as const) {
      Object.defineProperty(window.Element.prototype, key, {
        configurable: true,
        get(this: Element) {
          if (!this.isConnected) return 0
          const size = key === "clientWidth" || key === "clientHeight"
          const quirks = document.compatMode === "BackCompat"
          if (size && this === (quirks ? document.body : document.documentElement))
            return key === "clientWidth" ? view.viewport.width : view.viewport.height
          const box = view.current.boxes.get(this)?.[0]
          if (!box || (box.style.display === "inline" && !isReplaced(this))) return 0
          const border = (side: string) =>
            length(box.style["border-" + side + "-width"], box.width, box.style, view.viewport)
          if (!size) return Math.round(border(key === "clientLeft" ? "left" : "top"))
          const horizontal = key === "clientWidth"
          const dimension = horizontal ? "width" : "height"
          // In quirks mode the root's auto height fills at least the viewport.
          let extent = box[dimension]
          if (quirks && this === document.documentElement && !horizontal && auto(box.style.height))
            extent = Math.max(extent, view.viewport.height)
          const inset = horizontal ? border("left") + border("right") : border("top") + border("bottom")
          return Math.max(0, Math.round(extent - inset))
        },
      })
    }
    for (const [key, dimension] of [
      ["scrollWidth", "width"],
      ["scrollHeight", "height"],
    ] as const) {
      Object.defineProperty(document.documentElement, key, {
        configurable: true,
        get: () => (document.documentElement ? view.current.size[dimension] : 0),
      })
    }
  }

  seek(timeMs: number) {
    if (!this.animations) throw new Error("Enable animations to seek the document timeline")
    if (!Number.isFinite(timeMs) || timeMs < 0)
      throw new RangeError("Expected a nonnegative animation time in milliseconds")
    // Establish new CSS animations at the current time before advancing.
    void this.current
    this.animations.seek(timeMs)
    const callbacks = [...this.#frames]
    this.scripts?.frame(timeMs)
    for (const [key, callback] of callbacks) {
      if (this.#frames.delete(key)) callback.call(this.dom.window, timeMs)
    }
  }
  animate(
    element: Element,
    frames: Keyframe[] | PropertyIndexedKeyframes,
    options?: number | KeyframeAnimationOptions,
  ): AnimationHandle {
    if (!this.animations) throw new Error("Enable animations to animate an element")
    if (element.ownerDocument !== this.document) throw new Error("Expected an element in this document")
    return this.animations.animate(element, frames, options)
  }
  getAnimations(element?: Element): AnimationHandle[] {
    if (!this.animations) return []
    void this.current
    return this.animations.getAnimations(element)
  }
  enableScripts(options: Required<JavaScriptOptions>) {
    return (this.#loading ??= import("./scripts.js").then(async ({ Scripts }) => {
      if (this.#closed) throw new Error("Document is closed")
      const scripts = await Scripts.create(this, options)
      if (this.#closed) {
        scripts.close()
        throw new Error("Document is closed")
      }
      return (this.scripts = scripts)
    }))
  }

  #changed(records: MutationRecord[]) {
    if (!records.length) return
    this.invalidate()
    for (const { target, attributeName } of records) {
      const element = target.nodeType === 1 ? (target as Element) : target.parentElement
      if (!element) continue
      if (attributeName === "src") this.assets.images.delete(element)
      if (attributeName === "href" || (element.localName === "style" && !attributeName))
        this.assets.sheets.delete(element)
    }
  }

  get document() {
    return this.dom.window.document
  }
  invalidate() {
    this.#snapshot = undefined
  }
  replaceAssets(assets: Assets) {
    if (this.fontLoading) {
      installDocumentFonts(this.document, assets.fonts)
      this.fontGeneration++
    }
    this.assets = assets
    this.invalidate()
  }

  forMedia(medium: "print" | "screen", fragmentation: Fragmentation | null | undefined = this.fragmentation) {
    // Printing with screen styles still uses unscrolled, in-flow geometry.
    if (medium === "screen" && (fragmentation ?? undefined) === this.fragmentation && !this.current.sticky)
      return this.current
    this.#changed(this.observer.takeRecords())
    return snapshot(
      this.document,
      this.viewport,
      this.assets,
      this.#profile,
      this.transformFor,
      this.animations,
      fragmentation ?? undefined,
      this.filters,
      medium,
    )
  }

  get current() {
    if (this.#closed) throw new Error("Document is closed")
    this.#changed(this.observer.takeRecords())
    if (!this.#snapshot) {
      this.#snapshot = snapshot(
        this.document,
        this.viewport,
        this.assets,
        this.#profile,
        this.transformFor,
        this.animations,
        this.fragmentation,
        this.filters,
      )
      this.x = clamp(this.x, 0, this.#snapshot.size.width - this.viewport.width)
      this.y = clamp(this.y, 0, this.#snapshot.size.height - this.viewport.height)
      this.#snapshot.sticky?.(this.x, this.y)
    }
    return this.#snapshot
  }

  resize(viewport: Viewport) {
    if (viewport.width === this.viewport.width && viewport.height === this.viewport.height) return
    this.viewport = viewport
    this.invalidate()
    this.dom.window.dispatchEvent(new this.dom.window.Event("resize"))
  }

  rect(el: Element, client = false) {
    if (!el.isConnected) return null
    const { boxes, fixed } = this.current
    const rect = bounds((boxes.get(el) ?? []).map(visualBox))
    if (rect && client !== fixed.has(el)) {
      rect.x += client ? -this.x : this.x
      rect.y += client ? -this.y : this.y
    }
    return rect
  }

  #inViewport(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.viewport.width && y < this.viewport.height
  }

  hit(x: number, y: number): Element | null {
    if (!this.#inViewport(x, y) || !this.document.documentElement) return null
    const { root, fixed } = this.current
    return hitTest(root, fixed, this.viewport, x, y, this.x, this.y) ?? this.document.documentElement
  }

  hitAll(x: number, y: number): Element[] {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Expected finite coordinates")
    const element = this.document.documentElement
    if (!this.#inViewport(x, y) || !element) return []
    const { root, fixed } = this.current
    const stack = new Set<Element>()
    hitTest(root, fixed, this.viewport, x, y, this.x, this.y, stack)
    // The document element is the fallback even outside its painted box.
    stack.add(element)
    return [...stack]
  }

  scroll(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Expected finite scroll coordinates")
    const { size } = this.current
    const left = clamp(x, 0, size.width - this.viewport.width),
      top = clamp(y, 0, size.height - this.viewport.height)
    if (left === this.x && top === this.y) return
    this.x = left
    this.y = top
    this.#snapshot?.sticky?.(left, top)
    this.document.dispatchEvent(new this.dom.window.Event("scroll", { bubbles: true }))
  }

  fragment(hash: string) {
    let id = hash.slice(1)
    try {
      id = decodeURIComponent(id)
    } catch {
      /* Preserve literal percent signs in fragment IDs. */
    }
    const target = this.document.getElementById(id) ?? this.document.getElementsByName(id)[0]
    const rect = target && this.rect(target)
    if (rect) this.scroll(this.x, rect.y)
    else if (!id || id.toLowerCase() === "top") this.scroll(0, 0)
  }

  text(el: Element | null) {
    if (!el) return ""
    const state = this.current
    return (state.index ??= new TextIndex(state.text)).text(el)
  }

  find(text: string): TextMatch[] {
    if (!text.trim()) return []
    const state = this.current
    return (state.index ??= new TextIndex(state.text)).find(text, state.fixed, this.x, this.y)
  }

  clearCapture() {
    if (this.#snapshot) this.#snapshot.capture = undefined
  }

  capture(format: "png", options: ScreenshotOptions): Uint8Array
  capture(format: "rgba", options: ScreenshotOptions): PixelFrame
  capture(format: "png" | "rgba", options: ScreenshotOptions) {
    const state = this.current
    const { root, size, canvases, capture } = state
    const { fullPage: full = false, scale = 1, background = "white", renderer = "native" } = options
    const scrollX = full ? 0 : this.x,
      scrollY = full ? 0 : this.y
    // Reflow replaces the snapshot. Scroll offsets, capture options and canvas
    // pixels can still change while that same layout remains valid.
    if (
      format === "png" &&
      capture &&
      capture.full === full &&
      capture.scale === scale &&
      capture.renderer === renderer &&
      capture.background === background &&
      capture.scrollX === scrollX &&
      capture.scrollY === scrollY &&
      !canvases?.some((el, i) => canvasVersion(el) !== capture.versions?.[i])
    ) {
      return renderer === "native" ? Buffer.from(capture.png) : capture.png.slice()
    }
    let png: Uint8Array
    const reset = full && (this.x || this.y) ? state.sticky : undefined
    try {
      reset?.(0, 0)
      const target = full ? size : this.viewport
      const settings = { renderer, scale, background, layoutViewport: this.viewport, scrollX, scrollY }
      if (format === "rgba") return paintPixels(root, target, settings)
      png = paint(root, target, settings)
    } finally {
      reset?.(this.x, this.y)
    }
    // Keep a private copy of one small PNG. A caller can edit or transfer
    // its own array, and inactive history entries release this allocation.
    if (png.length <= 1024 * 1024) {
      state.capture = {
        full,
        scale,
        background,
        renderer,
        scrollX,
        scrollY,
        versions: canvases?.map(canvasVersion),
        png: Uint8Array.from(png),
      }
    } else state.capture = undefined
    return png
  }
  close() {
    if (this.#closed) return
    this.#closed = true
    this.#frames.clear()
    this.scripts?.close()
    this.storage.close()
    this.observer.disconnect()
    this.dom.window.close()
    this.invalidate()
  }
}
