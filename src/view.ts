import type { Scripts } from "./scripts.js"
import type { JavaScriptOptions } from "./script-options.js"
import { installControlTracking } from "./control-changes.js"
import { hitTest, clips } from "./hit.js"
import { installStyle } from "./dom-style.js"
import { bounds, clamp } from "./geometry.js"
import { Layout } from "./layout.js"
import { TextIndex } from "./text-index.js"
import { paint } from "./paint.js"
import { computeStyles, installMedia, type Style } from "./style.js"
import type { Box, TextRun, Viewport } from "./types.js"
import type { Resources } from "./resources.js"
import type { JSDOM } from "jsdom"

import type { ScreenshotOptions, TextMatch } from "./public.js"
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
  text: TextRun[]
  index?: TextIndex
}

function snapshot(document: Document, viewport: Viewport, assets: Assets): Snapshot {
  const boxes = new Map<Element, Box[]>(),
    fixed = new Set<Element>(),
    text: TextRun[] = []
  const size = { ...viewport }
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
    return { root, boxes, styles: new Map(), fixed, size, text }
  }
  const styles = computeStyles(document, viewport, assets.sheets)
  const root = new Layout(viewport, styles, assets.images).render(document.documentElement)
  function visit(node: Box | TextRun, anchored = false, clipX = false, clipY = false) {
    if (node.style.display === "none") return
    anchored ||= node.kind === "box" && node.style.position === "fixed" && !node.fixedToAncestor
    if (!anchored) {
      if (!clipX) size.width = Math.max(size.width, Math.ceil(node.x + node.width))
      if (!clipY) size.height = Math.max(size.height, Math.ceil(node.y + node.height))
    }
    if (node.kind === "text") {
      if (node.style.visibility === "visible") text.push(node)
      return
    }
    if (anchored) fixed.add(node.element)
    const entries = boxes.get(node.element) ?? []
    entries.push(node)
    boxes.set(node.element, entries)
    if (node.children.length) {
      const maskX = clipX || clips(node, "x"),
        maskY = clipY || clips(node, "y")
      if (node.lineExtent && !anchored) {
        if (!maskX) size.width = Math.max(size.width, Math.ceil(node.content.x + node.lineExtent.width))
        if (!maskY) size.height = Math.max(size.height, Math.ceil(node.content.y + node.lineExtent.height))
      }
      for (const child of node.children) visit(child, anchored, maskX, maskY)
    }
  }
  visit(root)
  return { root, boxes, styles, fixed, size, text }
}

export class View {
  readonly dom: JSDOM
  readonly observer: MutationObserver
  viewport: Viewport
  assets: Assets
  x = 0
  y = 0
  scripts?: Scripts
  #loading?: Promise<Scripts>
  #snapshot?: Snapshot
  #closed = false

  constructor(dom: JSDOM, viewport: Viewport, assets: Assets) {
    this.dom = dom
    this.viewport = viewport
    this.assets = assets
    const window = dom.window
    const document = window.document
    this.observer = new window.MutationObserver((records) => this.#changed(records))
    this.observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
    const invalidate = () => this.invalidate()
    installControlTracking(document.defaultView!, invalidate)
    for (const event of ["focusin", "focusout", "input", "change", "reset", "toggle"])
      document.addEventListener(event, invalidate, true)
    const view = this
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
      const list = (boxes.get(this) ?? []).map(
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
    for (const [key, dimension] of [
      ["offsetWidth", "width"],
      ["offsetHeight", "height"],
    ] as const) {
      Object.defineProperty(window.HTMLElement.prototype, key, {
        configurable: true,
        get(this: Element) {
          return Math.round(view.rect(this)?.[dimension] ?? 0)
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
  get current() {
    if (this.#closed) throw new Error("Document is closed")
    this.#changed(this.observer.takeRecords())
    if (!this.#snapshot) {
      this.#snapshot = snapshot(this.document, this.viewport, this.assets)
      this.x = clamp(this.x, 0, this.#snapshot.size.width - this.viewport.width)
      this.y = clamp(this.y, 0, this.#snapshot.size.height - this.viewport.height)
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
    const rect = bounds(boxes.get(el) ?? [])
    if (rect && client !== fixed.has(el)) {
      rect.x += client ? -this.x : this.x
      rect.y += client ? -this.y : this.y
    }
    return rect
  }

  hit(x: number, y: number): Element | null {
    if (!(x >= 0 && y >= 0 && x < this.viewport.width && y < this.viewport.height)) return null
    if (!this.document.documentElement) return null
    const { root, fixed } = this.current
    return hitTest(root, fixed, this.viewport, x, y, this.x, this.y) ?? this.document.documentElement
  }

  scroll(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Expected finite scroll coordinates")
    const { size } = this.current
    const left = clamp(x, 0, size.width - this.viewport.width),
      top = clamp(y, 0, size.height - this.viewport.height)
    if (left === this.x && top === this.y) return
    this.x = left
    this.y = top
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

  screenshot(options: ScreenshotOptions = {}) {
    const { root, size } = this.current
    return paint(root, options.fullPage ? size : this.viewport, {
      ...options,
      layoutViewport: this.viewport,
      scrollX: options.fullPage ? 0 : this.x,
      scrollY: options.fullPage ? 0 : this.y,
    })
  }
  close() {
    if (this.#closed) return
    this.#closed = true
    this.scripts?.close()
    this.observer.disconnect()
    this.dom.window.close()
    this.invalidate()
  }
}
