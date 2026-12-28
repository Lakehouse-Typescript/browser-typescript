// This self-contained function is compiled once inside each QuickJS document.
// Its closures and prototypes all belong to that document's guest runtime.
export function installWindow(
  bridge: (message: string) => string,
  installStorage: typeof import("./storage.js").installStorage,
  installCanvas?: (
    proto: object,
    call: (op: string, id: number, ...args: unknown[]) => unknown,
    targetId: (target: object) => number,
  ) => void,
  installAnimations?: (
    proto: object,
    call: (op: string, id: number, ...args: unknown[]) => unknown,
    targetId: (target: object) => number,
    node: (id: number | null) => object | null,
  ) => void,
  installFonts?: (document: object, call: (op: string, id: number, ...args: unknown[]) => unknown) => void,
) {
  class DOMException extends Error {
    constructor(message = "", name = "Error") {
      super(message)
      this.name = name
    }
    get code() {
      return this.name === "SecurityError"
        ? 18
        : this.name === "QuotaExceededError"
          ? 22
          : this.name === "InvalidStateError"
            ? 11
            : 0
    }
  }
  const encode = JSON.stringify
  const decode = JSON.parse
  function call(op: string, id: number, ...args: unknown[]) {
    const result = decode(bridge(encode([op, id, args])))
    if (result.error) {
      if (op === "storage") throw new DOMException(result.error, result.name)
      const error = new Error(result.error)
      error.name = result.name
      throw error
    }
    return result.value
  }
  let sequence = 0
  const nodes = new Map<number, PageNode>()
  const ids = new WeakMap<object, number>()
  const targetId = (target: object) => {
    const id = ids.get(target)
    if (id === undefined) throw new TypeError("Expected a DOM node")
    return id
  }
  function node(id: number | null): PageNode | null {
    if (!id) return null
    const cached = nodes.get(id)
    if (cached) return cached
    const result = new PageNode()
    nodes.set(id, result)
    ids.set(result, id)
    return result
  }
  const list = (numbers: number[]) => {
    const items = numbers.map(node)
    return Object.assign(items, { item: (i: number) => items[i] ?? null })
  }
  function live(id: number, kind: string, name?: string) {
    // Read one node at a time so mutations during iteration take effect immediately.
    const read = (key: number | string | null) => call("collection", id, kind, name, key)
    const collection = {
      get length() {
        return read(null) as number
      },
      item(index: number) {
        return node(read(Number(index) >>> 0))
      },
      namedItem(key: string) {
        return node(read(String(key)))
      },
      *[Symbol.iterator](): IterableIterator<PageNode> {
        for (let i = 0; ; i++) {
          const value = collection.item(i)
          if (!value) return
          yield value
        }
      },
      forEach(fn: (item: PageNode, index: number, items: unknown) => void, receiver?: unknown) {
        let i = 0
        for (const value of collection) fn.call(receiver, value, i++, this)
      },
    }
    return new Proxy(collection, {
      get(target, key) {
        if (typeof key === "string" && /^(?:0|[1-9]\d*)$/.test(key))
          return target.item(Number(key)) ?? undefined
        return Reflect.get(target, key)
      },
    })
  }
  function report(error: unknown) {
    call("report", 0, String(error))
  }
  // Report failures separately so a throw after preventDefault() preserves cancellation.
  function invoke<T extends unknown[]>(callback: (...args: T) => unknown, receiver: object, args: T) {
    try {
      const value = callback.apply(receiver, args)
      if (value instanceof Promise) value.catch(report)
    } catch (error) {
      report(error)
    }
  }
  const nameOf = (key: string) =>
    key.startsWith("--") ? key : key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())
  function styles(id: number, computed = false) {
    const getPropertyValue = (name: string) => call("css", id, name, computed)
    function setProperty(name: string, value: unknown, priority?: string) {
      if (computed) throw new TypeError("Computed styles are read-only")
      call("cssSet", id, name, String(value), priority)
    }
    return new Proxy(
      {
        getPropertyValue,
        setProperty,
        removeProperty(name: string) {
          if (computed) throw new TypeError("Computed styles are read-only")
          return call("cssRemove", id, name)
        },
      },
      {
        get(target, key) {
          if (typeof key !== "string" || key in target) return Reflect.get(target, key)
          return key === "cssText" ? call("cssText", id) : getPropertyValue(nameOf(key))
        },
        set(_target, key, value) {
          if (computed) throw new TypeError("Computed styles are read-only")
          if (key === "cssText") call("cssReplace", id, String(value))
          else setProperty(nameOf(String(key)), value)
          return true
        },
      },
    )
  }
  class PageEvent {
    type: string
    bubbles: boolean
    cancelable: boolean
    composed: boolean
    defaultPrevented = false
    target: object | null = null
    currentTarget: object | null = null
    eventPhase = 0
    timeStamp = 0
    flags = 0
    passive = false
    kind = "event"
    constructor(type: string, init: EventInit = {}) {
      this.type = String(type)
      this.bubbles = !!init.bubbles
      this.cancelable = !!init.cancelable
      this.composed = !!init.composed
    }
    preventDefault() {
      if (this.cancelable && !this.passive) {
        this.defaultPrevented = true
        this.flags |= 1
      }
    }
    stopPropagation() {
      this.flags |= 2
    }
    stopImmediatePropagation() {
      this.flags |= 4
    }
  }
  const modifiers = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false }
  const fields: Record<string, Record<string, unknown>> = {
    event: {},
    mouse: { ...modifiers, clientX: 0, clientY: 0, screenX: 0, screenY: 0, button: 0, buttons: 0, detail: 0 },
    key: { ...modifiers, key: "", code: "", repeat: false, location: 0 },
    input: { data: null, inputType: "", isComposing: false },
    submit: { submitter: null },
    hash: { oldURL: "", newURL: "" },
  }
  function eventClass(kind: string) {
    return class extends PageEvent {
      constructor(type: string, init: EventInit = {}) {
        super(type, init)
        this.kind = kind
        for (const [name, fallback] of Object.entries(fields[kind]))
          Reflect.set(this, name, Reflect.get(init, name) ?? fallback)
      }
    }
  }
  const constructors: Record<string, typeof PageEvent> = {
    event: PageEvent,
    mouse: eventClass("mouse"),
    key: eventClass("key"),
    input: eventClass("input"),
    submit: eventClass("submit"),
    hash: eventClass("hash"),
  }
  const dispatching = new Map<number, PageEvent>()
  type Listener = ((event: PageEvent) => unknown) | { handleEvent(event: PageEvent): unknown }
  const listeners = new Map<
    number,
    { target: object; type: string; callback: Listener; once: boolean; capture: boolean; passive: boolean }
  >()
  function keyOf(target: object, type: string, callback: Listener, capture: boolean) {
    for (const [id, l] of listeners)
      if (l.target === target && l.type === type && l.callback === callback && l.capture === capture)
        return id
    return undefined
  }
  class PageTarget {
    addEventListener(type: string, callback: Listener, options?: boolean | AddEventListenerOptions) {
      const capture = typeof options === "boolean" ? options : !!options?.capture
      const once = typeof options === "object" && !!options?.once
      const passive = typeof options === "object" && !!options?.passive
      if (
        (typeof callback !== "function" && typeof callback?.handleEvent !== "function") ||
        keyOf(this, type, callback, capture) !== undefined
      )
        return
      const id = ++sequence
      call("listen", targetId(this), type, id, capture, once, passive)
      listeners.set(id, { target: this, type, callback, capture, once, passive })
    }
    removeEventListener(type: string, callback: Listener, options?: boolean | EventListenerOptions) {
      const id = keyOf(this, type, callback, typeof options === "boolean" ? options : !!options?.capture)
      if (id !== undefined) {
        call("unlisten", targetId(this), id)
        listeners.delete(id)
      }
    }
    dispatchEvent(event: PageEvent) {
      if (!(event instanceof PageEvent)) throw new TypeError("Expected an Event")
      if (event.eventPhase !== 0) throw new Error("Event is already being dispatched")
      const init: Record<string, unknown> = {
        bubbles: event.bubbles,
        cancelable: event.cancelable,
        composed: event.composed,
        defaultPrevented: event.defaultPrevented,
      }
      for (const name of Object.keys(fields[event.kind])) {
        const value = Reflect.get(event, name)
        init[name] = name === "submitter" && value ? targetId(value) : value
      }
      const key = ++sequence
      dispatching.set(key, event)
      event.target = this
      try {
        const accepted = call("dispatch", targetId(this), event.type, event.kind, init, key)
        if (!accepted) event.preventDefault()
        return accepted
      } finally {
        event.flags = 0
        dispatching.delete(key)
      }
    }
  }
  type Handler = (this: object, event: PageEvent) => unknown
  const inline = new WeakMap<object, Map<string, { callback: Handler; handler: Handler }>>()
  function handlerTarget(target: PageTarget, name: string) {
    if (name === "onload" && target instanceof PageNode && targetId(target) === call("relation", 1, "body"))
      return host as unknown as PageTarget
    return target
  }
  function setInline(target: PageTarget, name: string, callback: Handler | null) {
    const owner = handlerTarget(target, name)
    const registered = inline.get(owner) ?? new Map()
    const prior = registered.get(name)
    if (typeof callback === "function") {
      if (prior) {
        prior.callback = callback
        return
      }
      const handler = function (this: object, event: PageEvent) {
        const value = registered.get(name)?.callback.call(this, event)
        if (value === false) event.preventDefault()
        return value
      }
      owner.addEventListener(name.slice(2), handler)
      registered.set(name, { callback, handler })
    } else if (prior) {
      owner.removeEventListener(name.slice(2), prior.handler)
      registered.delete(name)
    }
    inline.set(owner, registered)
  }
  function installHandler(entry?: [number, string, string | null]) {
    if (!entry) return
    const [id, name, source] = entry
    let callback: Handler | null = null
    try {
      if (source !== null) callback = new Function("event", source) as Handler
    } catch (error) {
      report(error)
    }
    setInline(node(id)!, name, callback)
  }
  function on(target: PageTarget, name: string) {
    Object.defineProperty(target, name, {
      configurable: true,
      get() {
        if (this instanceof PageNode) installHandler(call("attributeHandler", targetId(this), name))
        return inline.get(handlerTarget(this, name))?.get(name)?.callback ?? null
      },
      set(callback: Handler | null) {
        if (this instanceof PageNode) call("attributeHandler", targetId(this), name)
        setInline(this, name, callback)
      },
    })
  }
  class PageNode extends PageTarget {
    querySelector(selector: string) {
      return node(call("query", targetId(this), selector))
    }
    querySelectorAll(selector: string) {
      return list(call("all", targetId(this), selector))
    }
    getElementById(id: string) {
      return node(call("byId", targetId(this), id))
    }
    getElementsByClassName(name: string) {
      return live(targetId(this), "byClass", String(name))
    }
    getElementsByTagName(name: string) {
      return live(targetId(this), "byTag", String(name))
    }
    createElement(tag: string) {
      return node(call("create", targetId(this), tag))
    }
    createTextNode(value: string) {
      return node(call("text", targetId(this), String(value)))
    }
    createDocumentFragment() {
      return node(call("fragment", targetId(this)))
    }
    elementFromPoint(x: number, y: number) {
      return node(call("point", targetId(this), x, y))
    }
    #children?: ReturnType<typeof live>
    #childNodes?: ReturnType<typeof live>
    get children() {
      return (this.#children ??= live(targetId(this), "children"))
    }
    get childNodes() {
      return (this.#childNodes ??= live(targetId(this), "childNodes"))
    }
    cloneNode(deep = false) {
      return node(call("clone", targetId(this), deep))
    }
    contains(child: PageNode | null) {
      return call("contains", targetId(this), child && targetId(child))
    }
    appendChild(child: PageNode) {
      return this.insertBefore(child, null)
    }
    insertBefore(child: PageNode, other: PageNode | null) {
      return node(call("insert", targetId(this), targetId(child), other && targetId(other)))
    }
    replaceChild(child: PageNode, other: PageNode) {
      return node(call("replace", targetId(this), targetId(child), targetId(other)))
    }
    removeChild(child: PageNode) {
      return node(call("removeChild", targetId(this), targetId(child)))
    }
    append(...children: (string | PageNode)[]) {
      for (const item of children)
        this.appendChild(item instanceof PageNode ? item : this.createTextNode(String(item))!)
    }
    prepend(...children: (string | PageNode)[]) {
      const first = node(call("relation", targetId(this), "firstChild"))
      for (const item of children)
        this.insertBefore(item instanceof PageNode ? item : this.createTextNode(String(item))!, first)
    }
    replaceChildren(...children: (string | PageNode)[]) {
      call("write", targetId(this), "textContent", "")
      this.append(...children)
    }
    closest(selector: string) {
      return node(call("closest", targetId(this), selector))
    }
    get style() {
      return styles(targetId(this))
    }
    set style(css: unknown) {
      call("cssReplace", targetId(this), String(css))
    }
    get classList() {
      const id = targetId(this)
      return {
        add: (...names: string[]) => call("classAdd", id, ...names),
        remove: (...names: string[]) => call("classRemove", id, ...names),
        toggle: (name: string, force?: boolean) => call("classToggle", id, name, force),
        contains: (name: string) => call("classContains", id, name),
        replace: (from: string, to: string) => call("classReplace", id, from, to),
        get value() {
          return call("read", id, "className")
        },
        toString() {
          return this.value
        },
      }
    }
    get dataset() {
      const id = targetId(this)
      const attr = (key: PropertyKey) => "data-" + nameOf(String(key))
      return new Proxy(Object.create(null), {
        get: (_, key) => call("attribute", id, attr(key)) ?? undefined,
        set: (_, key, value) => {
          call("setAttribute", id, attr(key), String(value))
          return true
        },
        deleteProperty: (_, key) => {
          call("removeAttribute", id, attr(key))
          return true
        },
      })
    }
  }
  for (const name of "nodeType nodeName nodeValue tagName localName id className textContent innerText innerHTML outerHTML value checked selected selectedIndex disabled hidden href src name type placeholder title alt width height htmlFor open required readOnly multiple offsetWidth offsetHeight clientWidth clientHeight clientLeft clientTop scrollWidth scrollHeight isConnected childElementCount URL baseURI readyState".split(
    " ",
  )) {
    Object.defineProperty(PageNode.prototype, name, {
      get() {
        return call("read", targetId(this), name)
      },
      set(value) {
        call("write", targetId(this), name === "innerText" ? "textContent" : name, value)
      },
    })
  }
  for (const name of "body head documentElement parentNode parentElement firstChild lastChild firstElementChild lastElementChild nextSibling previousSibling nextElementSibling previousElementSibling activeElement ownerDocument currentScript".split(
    " ",
  )) {
    Object.defineProperty(PageNode.prototype, name, {
      get() {
        return node(call("relation", targetId(this), name))
      },
    })
  }
  for (const [name, op] of Object.entries({
    setAttribute: "setAttribute",
    getAttribute: "attribute",
    removeAttribute: "removeAttribute",
    toggleAttribute: "toggleAttribute",
    hasAttribute: "hasAttribute",
    getAttributeNames: "attributes",
    getBoundingClientRect: "rect",
    getClientRects: "rects",
    matches: "matches",
    click: "click",
    focus: "focus",
    blur: "blur",
    remove: "remove",
  }))
    Object.defineProperty(PageNode.prototype, name, {
      value: function (...args: unknown[]) {
        const id = targetId(this)
        const result = call(op, id, ...args)
        if (op === "setAttribute" || op === "removeAttribute" || op === "toggleAttribute") {
          const key = String(args[0]).toLowerCase()
          if (key.startsWith("on")) installHandler(call("attributeHandler", id, key, op === "setAttribute"))
        }
        return result
      },
    })

  installCanvas?.(PageNode.prototype, call, targetId)
  installAnimations?.(PageNode.prototype, call, targetId, node)
  const host = globalThis
  let storageQuota = Infinity
  installStorage(host, (name, action, key, value) => {
    // Avoid serializing a write that cannot fit even in an empty area.
    if (typeof key === "string" && value !== undefined && key.length + value.length > storageQuota)
      throw new DOMException("Storage quota exceeded", "QuotaExceededError")
    const result = call("storage", 0, name, action, key, value)
    if (action === "check") storageQuota = result
    return result
  })
  const doc = node(1)!
  Object.assign(doc, {
    elementsFromPoint(this: PageNode, x: number, y: number) {
      if (this !== doc) throw new TypeError("Expected a document")
      // Coerce before JSON turns non-finite coordinates into null.
      x = +x
      y = +y
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Expected finite coordinates")
      return call("points", 1, x, y).map(node)
    },
  })
  installFonts?.(doc, call)
  ids.set(host, 0)
  const timers = new Map<
    number,
    { callback: (...args: unknown[]) => void; args: unknown[]; repeat: boolean; frame: boolean }
  >()
  function schedule(
    callback: (...args: unknown[]) => void,
    ms: number,
    args: unknown[],
    repeat = false,
    frame = false,
  ) {
    if (typeof callback !== "function") throw new TypeError("Expected a callback")
    const id = ++sequence
    call("schedule", 0, id, Number(ms) || 0, repeat, frame)
    timers.set(id, { callback, args, repeat, frame })
    return id
  }
  function clear(id: number) {
    timers.delete(id)
    call("clear", 0, id)
  }
  Object.assign(host, {
    window: host,
    DOMException,
    self: host,
    top: host,
    parent: host,
    document: doc,
    Node: PageNode,
    Element: PageNode,
    HTMLElement: PageNode,
    EventTarget: PageTarget,
    Event: PageEvent,
    MouseEvent: constructors.mouse,
    KeyboardEvent: constructors.key,
    InputEvent: constructors.input,
    HashChangeEvent: constructors.hash,
    SubmitEvent: constructors.submit,
    setTimeout: (fn: () => void, ms: number, ...args: unknown[]) => schedule(fn, ms, args),
    setInterval: (fn: () => void, ms: number, ...args: unknown[]) => schedule(fn, ms, args, true),
    clearTimeout: clear,
    clearInterval: clear,
    requestAnimationFrame: (fn: () => void) => schedule(fn, 16, [], false, true),
    cancelAnimationFrame: clear,
    queueMicrotask: (fn: () => void) => {
      Promise.resolve().then(fn).catch(report)
    },
    performance: { now: () => call("now", 0) },
    getComputedStyle: (target: PageNode) => styles(targetId(target), true),
    matchMedia: (query: string) => ({
      media: query,
      get matches() {
        return call("media", 0, query)
      },
    }),
    scrollTo: (x: number, y: number) => call("scroll", 0, x, y),
    console: Object.fromEntries(
      ["log", "info", "warn", "error", "debug"].map((level) => [
        level,
        (...values: unknown[]) =>
          call("log", 0, level, values.map((v) => (typeof v === "object" ? encode(v) : String(v))).join(" ")),
      ]),
    ),
  })
  for (const method of ["addEventListener", "removeEventListener", "dispatchEvent"] as const)
    Object.defineProperty(host, method, { value: PageTarget.prototype[method].bind(host) })
  for (const key of ["innerWidth", "innerHeight", "scrollX", "scrollY"])
    Object.defineProperty(host, key, { get: () => call("window", 0, key) })
  const location = { toString: () => call("window", 0, "location").href }
  for (const key of "href origin protocol host hostname port pathname search hash".split(" "))
    Object.defineProperty(location, key, { enumerable: true, get: () => call("window", 0, "location")[key] })
  Object.defineProperty(host, "location", { value: location })
  Object.defineProperties(doc, { defaultView: { value: host }, location: { value: location } })
  const types =
    "click beforeinput input change submit reset focus blur keydown keyup load error resize scroll hashchange readystatechange".split(
      " ",
    )
  for (const type of types) {
    on(PageTarget.prototype, "on" + type)
    on(host as unknown as PageTarget, "on" + type)
  }
  return (json: string) => {
    const message = decode(json)
    if (message.init || message.handlers) {
      for (const entry of message.handlers ?? call("handlers", 1, ...types)) installHandler(entry)
    } else if (message.event) {
      const l = listeners.get(message.event)
      if (!l) return 0
      if (l.once) listeners.delete(message.event)
      const ctor = constructors[message.kind ?? "event"]
      if (message.kind === "submit") message.submitter = node(message.submitter)
      const event = dispatching.get(message.dispatch) ?? new ctor(message.type, message)
      event.target = message.target ? node(message.target) : host
      event.currentTarget = l.target
      event.defaultPrevented = message.defaultPrevented
      event.eventPhase = message.eventPhase
      event.timeStamp = message.timeStamp
      event.passive = l.passive
      try {
        if (typeof l.callback === "function") invoke(l.callback, l.target, [event])
        else invoke(l.callback.handleEvent, l.callback, [event])
        return event.flags
      } finally {
        event.currentTarget = null
        event.eventPhase = 0
        event.passive = false
      }
    } else if (message.timer) {
      const timer = timers.get(message.timer)
      if (timer) {
        if (!timer.repeat) timers.delete(message.timer)
        invoke(timer.callback, host, timer.frame ? [message.time] : timer.args)
      }
    }
    return 0
  }
}
