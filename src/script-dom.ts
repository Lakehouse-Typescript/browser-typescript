import { fontList } from "./font-loading.js"
import { AnimationBridge } from "./script-animation.js"
import { CanvasBridge } from "./script-canvas.js"
import type { View } from "./view.js"

// Only primitives and document-local node numbers cross the WASM boundary.
// A guest never receives a jsdom wrapper, a host callback, or a property path.
const readable = new Set(
  "nodeType nodeName nodeValue tagName localName id className textContent innerHTML outerHTML value checked selected selectedIndex disabled hidden href src name type placeholder title alt width height htmlFor open required readOnly multiple offsetWidth offsetHeight clientWidth clientHeight clientLeft clientTop scrollWidth scrollHeight isConnected childElementCount URL baseURI".split(
    " ",
  ),
)
const writable = new Set(
  "nodeValue id className textContent innerHTML outerHTML value checked selected selectedIndex disabled hidden href src name type placeholder title alt width height htmlFor open required readOnly multiple".split(
    " ",
  ),
)
const relations = new Set(
  "body head documentElement parentNode parentElement firstChild lastChild firstElementChild lastElementChild nextSibling previousSibling nextElementSibling previousElementSibling activeElement ownerDocument".split(
    " ",
  ),
)
const booleans = new Set("checked selected disabled hidden open required readOnly multiple".split(" "))

type Notify = (payload: object) => number
export class ScriptDOM {
  readonly #view: View
  #canvas?: CanvasBridge
  #animations?: AnimationBridge
  readonly #nodes: Node[] = []
  readonly #ids = new WeakMap<Node, number>()
  readonly #listeners = new Map<number, () => void>()
  readonly #notify: Notify
  readonly #dispatchIds = new WeakMap<Event, number>()
  readonly #attributes = new WeakMap<Element, Map<string, string>>()
  readonly #watching = new Set<string>()
  currentScript: Element | null = null
  #readyState: DocumentReadyState = "complete"
  get readyState() {
    return this.#readyState
  }
  set readyState(value: DocumentReadyState) {
    if (value === this.#readyState) return
    this.#readyState = value
    const doc = this.#view.document
    doc.dispatchEvent(new this.#view.dom.window.Event("readystatechange"))
  }
  constructor(view: View, notify: Notify) {
    this.#view = view
    this.#notify = notify
    this.id(view.document)
  }

  id(node: Node | null | undefined): number | null {
    if (!node) return null
    const old = this.#ids.get(node)
    if (old !== undefined) return old
    if (this.#nodes.length >= 50000) throw new RangeError("Script node limit reached")
    const id = this.#nodes.push(node)
    this.#ids.set(node, id)
    return id
  }
  #node(id: unknown) {
    const node = typeof id === "number" && Number.isInteger(id) && this.#nodes[id - 1]
    if (!node || (node !== this.#view.document && node.ownerDocument !== this.#view.document))
      throw new TypeError("Expected a node in this document")
    return node
  }

  // Track only attribute text. A property assignment such as button.onclick = fn
  // keeps precedence until the corresponding markup actually changes.
  #attribute(el: Element, name: string, assigned = false) {
    if (!name.startsWith("on") || !this.#watching.has(name.slice(2))) return
    const value = el.getAttribute(name)
    let attrs = this.#attributes.get(el)
    if (!assigned && (attrs?.get(name) ?? null) === value) return
    if (!attrs) this.#attributes.set(el, (attrs = new Map()))
    if (value === null) attrs.delete(name)
    else attrs.set(name, value)
    return [this.id(el), name, value]
  }
  // Capture runs before target handlers, even for a host-side DOM change followed
  // immediately by click(), before a MutationObserver could run.
  readonly #refresh = (event: Event) => {
    const win = this.#view.dom.window
    const path = event.target === win && event.type === "load" ? [win.document.body] : event.composedPath()
    const changed = []
    for (const item of path) {
      if (!(item instanceof win.Element)) continue
      const entry = this.#attribute(item, "on" + event.type)
      if (entry) changed.push(entry)
    }
    if (changed.length) this.#notify({ handlers: changed })
  }
  #eventFields(event: Event) {
    const win = this.#view.dom.window
    if (event instanceof win.MouseEvent || event instanceof win.KeyboardEvent) {
      const { ctrlKey, altKey, metaKey, shiftKey } = event
      const modifiers = { ctrlKey, altKey, metaKey, shiftKey }
      if (event instanceof win.MouseEvent) {
        const { clientX, clientY, screenX, screenY, button, buttons, detail } = event
        return { kind: "mouse", ...modifiers, clientX, clientY, screenX, screenY, button, buttons, detail }
      }
      const { key, code, repeat, location } = event
      return { kind: "key", ...modifiers, key, code, repeat, location }
    }
    if (event instanceof win.InputEvent) {
      const { data, inputType, isComposing } = event
      return { kind: "input", data, inputType, isComposing }
    }
    if (event instanceof win.SubmitEvent)
      return { kind: "submit", submitter: this.id((event as SubmitEvent).submitter) }
    if (event instanceof win.HashChangeEvent)
      return { kind: "hash", oldURL: event.oldURL, newURL: event.newURL }
    return {}
  }

  #listen(target: EventTarget, type: string, key: number, capture: boolean, once: boolean, passive: boolean) {
    if (this.#listeners.size >= 4096) throw new RangeError("Script listener limit reached")
    const win = this.#view.dom.window
    const listener = (event: Event) => {
      if (once) this.#listeners.delete(key)
      const node = event.target
      const flags = this.#notify({
        event: key,
        dispatch: this.#dispatchIds.get(event),
        type: event.type,
        target: node instanceof win.Node ? this.id(node) : 0,
        bubbles: event.bubbles,
        cancelable: event.cancelable,
        composed: event.composed,
        defaultPrevented: event.defaultPrevented,
        eventPhase: event.eventPhase,
        timeStamp: event.timeStamp,
        ...this.#eventFields(event),
      })
      if (flags & 1) event.preventDefault()
      if (flags & 4) event.stopImmediatePropagation()
      else if (flags & 2) event.stopPropagation()
    }
    target.addEventListener(type, listener, { capture, once, passive })
    this.#listeners.set(key, () => target.removeEventListener(type, listener, capture))
  }

  #dispatch(
    target: EventTarget,
    type: string,
    kind: unknown,
    init: EventInit & { submitter?: number; defaultPrevented?: boolean },
    key: number,
  ) {
    const win = this.#view.dom.window
    const { submitter, ...options } = init
    let event: Event
    switch (kind) {
      case "mouse":
        event = new win.MouseEvent(type, options)
        break
      case "key":
        event = new win.KeyboardEvent(type, options)
        break
      case "input":
        event = new win.InputEvent(type, options)
        break
      case "hash":
        event = new win.HashChangeEvent(type, options)
        break
      case "submit":
        event = new win.SubmitEvent(type, {
          ...options,
          submitter: submitter ? (this.#node(submitter) as HTMLElement) : null,
        })
        break
      default:
        event = new win.Event(type, options)
    }
    if (init.defaultPrevented) event.preventDefault()
    this.#dispatchIds.set(event, key)
    try {
      return target.dispatchEvent(event)
    } finally {
      this.#dispatchIds.delete(event)
    }
  }

  run(op: string, id: number, args: unknown[]): unknown {
    const doc = this.#view.document,
      win = doc.defaultView!
    const [a, b, c, d] = args
    const key = String(a)
    if (op === "window") {
      switch (key) {
        case "innerWidth":
          return this.#view.viewport.width
        case "innerHeight":
          return this.#view.viewport.height
        case "scrollX":
          return this.#view.x
        case "scrollY":
          return this.#view.y
        case "location": {
          const { href, origin, protocol, host, hostname, port, pathname, search, hash } = doc.location
          return { href, origin, protocol, host, hostname, port, pathname, search, hash }
        }
      }
    }
    if (op === "scroll") return this.#view.scroll(Number(a), Number(b))
    if (op === "media") return win.matchMedia(key).matches
    if (op === "unlisten") {
      this.#listeners.get(Number(a))?.()
      this.#listeners.delete(Number(a))
      return
    }
    const target = id === 0 ? win : this.#node(id)
    if (op === "listen") return this.#listen(target, key, Number(b), !!c, !!d, !!args[4])
    if (op === "dispatch") return this.#dispatch(target, key, b, c as EventInit, Number(d))
    const node = this.#node(id)
    if (op === "fonts" && node === doc && this.#view.fontLoading) {
      if (key === "check") return doc.fonts.check(String(b), String(c))
      if (key === "list")
        return {
          generation: this.#view.fontGeneration,
          faces: fontList(doc, b == null ? undefined : String(b), c == null ? undefined : String(c)),
        }
    }
    if (op === "animation")
      return (this.#animations ??= new AnimationBridge(this.#view, (node) => this.id(node))).run(
        node,
        key,
        args.slice(1),
      )
    if (op === "canvas")
      return (this.#canvas ??= new CanvasBridge(this.#view, (id) => this.#node(id))).run(
        node,
        key,
        args.slice(1),
      )
    const el = node as HTMLElement
    const parent = node as ParentNode
    const ids = (nodes: ArrayLike<Node>) => Array.from(nodes, (child) => this.id(child))
    switch (op) {
      case "read": {
        if (node === doc && key === "readyState") return this.readyState
        if (key === "innerText" && el.nodeType === 1) return this.#view.text(el)
        if (!readable.has(key)) break
        const value = Reflect.get(node, key)
        return value == null || ["number", "string", "boolean"].includes(typeof value) ? value : undefined
      }
      case "write": {
        if (
          !writable.has(key) ||
          !(
            node.nodeType === 1 ||
            key === "textContent" ||
            key === "nodeValue" ||
            (node === doc && key === "title")
          )
        )
          break
        if (key === "innerHTML" && String(b).length > 1024 * 1024) throw new RangeError("HTML exceeds 1 MiB")
        Reflect.set(
          node,
          key,
          booleans.has(key)
            ? !!b
            : key === "selectedIndex"
              ? Number(b)
              : b === null && key === "textContent"
                ? ""
                : String(b),
        )
        return
      }
      case "relation": {
        if (node === doc && key === "currentScript") return this.id(this.currentScript)
        if (!relations.has(key)) break
        const value = Reflect.get(node, key)
        return value instanceof win.Node ? this.id(value) : null
      }
      case "collection": {
        const root = node as Document | Element
        const items =
          key === "children"
            ? parent.children
            : key === "childNodes"
              ? node.childNodes
              : key === "byClass"
                ? root.getElementsByClassName(String(b))
                : root.getElementsByTagName(String(b))
        if (c === null) return items.length
        if (typeof c === "number") return this.id(items.item(c))
        return "namedItem" in items ? this.id(items.namedItem(String(c))) : null
      }
      case "query":
        return this.id(parent.querySelector(key))
      case "all":
        return ids(parent.querySelectorAll(key))
      case "byId":
        return this.id(doc.getElementById(key))
      case "create":
        return this.id(doc.createElement(key))
      case "text":
        return this.id(doc.createTextNode(key))
      case "fragment":
        return this.id(doc.createDocumentFragment())
      case "point":
        return this.id(doc.elementFromPoint(Number(a), Number(b)))
      case "points":
        return ids(doc.elementsFromPoint(Number(a), Number(b)))
      case "matches":
        return el.matches(key)
      case "closest":
        return this.id(el.closest(key))
      case "attribute":
        return el.getAttribute(key)
      case "setAttribute":
        return el.setAttribute(key, String(b))
      case "hasAttribute":
        return el.hasAttribute(key)
      case "removeAttribute":
        return el.removeAttribute(key)
      case "toggleAttribute":
        return el.toggleAttribute(key, b == null ? undefined : !!b)
      case "attributes":
        return el.getAttributeNames()
      case "clone":
        return this.id(node.cloneNode(!!a))
      case "contains":
        return node.contains(a == null ? null : this.#node(a))
      case "insert":
        return this.id(node.insertBefore(this.#node(a), b == null ? null : this.#node(b)))
      case "removeChild":
        return this.id(node.removeChild(this.#node(a)))
      case "replace":
        return this.id(node.replaceChild(this.#node(a), this.#node(b)))
      case "remove":
        return el.remove()
      case "focus":
        return el.focus()
      case "blur":
        return el.blur()
      case "click":
        return el.click()
      case "rect":
        return el.getBoundingClientRect().toJSON()
      case "rects":
        return Array.from(el.getClientRects(), (r) => r.toJSON())
      case "css":
        return (b ? win.getComputedStyle(el) : el.style).getPropertyValue(key)
      case "cssSet":
        return el.style.setProperty(key, String(b), c === "important" ? "important" : "")
      case "cssRemove":
        return el.style.removeProperty(key)
      case "cssText":
        return el.style.cssText
      case "cssReplace":
        el.style.cssText = key
        return
      case "classAdd":
        return el.classList.add(...args.map(String))
      case "classRemove":
        return el.classList.remove(...args.map(String))
      case "classContains":
        return el.classList.contains(key)
      case "classToggle":
        return el.classList.toggle(key, b == null ? undefined : !!b)
      case "classReplace":
        return el.classList.replace(key, String(b))
      case "attributeHandler":
        return node instanceof win.Element ? this.#attribute(node, key, b === true) : undefined
      case "handlers": {
        for (const type of args) {
          if (typeof type !== "string" || !/^[a-z]+$/.test(type)) continue
          this.#watching.add(type)
          win.addEventListener(type, this.#refresh, true)
        }
        const changes = []
        for (const item of doc.querySelectorAll("*"))
          for (const name of item.getAttributeNames()) {
            const entry = this.#attribute(item, name)
            if (entry) changes.push(entry)
          }
        return changes
      }
    }
    throw new TypeError("Unsupported DOM operation")
  }
  close() {
    for (const remove of this.#listeners.values()) remove()
    this.#listeners.clear()
    for (const type of this.#watching) this.#view.dom.window.removeEventListener(type, this.#refresh, true)
    this.#watching.clear()
    this.#canvas = undefined
    this.#animations = undefined
    this.#nodes.length = 0
  }
}
