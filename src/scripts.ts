import { installStorage } from "./storage.js"
import { fontsBootstrap } from "./script-fonts.js"
import { animationBootstrap } from "./script-animation.js"
import { canvasBootstrap } from "./script-canvas.js"
import { getQuickJS, type QuickJSContext, type QuickJSHandle } from "quickjs-emscripten"
import { ScriptDOM } from "./script-dom.js"
import { installWindow } from "./script-window.js"
import {
  classicScript,
  type ConsoleMessage,
  type JavaScriptOptions,
  type ScriptError,
  type ScriptSource,
} from "./script-options.js"
import type { View } from "./view.js"

interface Timer {
  delay: number
  remaining: number
  due: number
  repeat: boolean
  handle?: NodeJS.Timeout
}
interface Evaluation {
  value: QuickJSHandle
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timeout: NodeJS.Timeout
}

class GuestError extends Error {
  constructor(
    message: string,
    readonly guestStack?: string,
  ) {
    super(message)
    if (guestStack) this.stack = message + "\n" + guestStack
  }
}

function asError(reason: unknown) {
  return reason instanceof Error ? reason : new Error(String(reason))
}

// QuickJS's consume() releases a handle only when the callback returns normally.
// Serialization and error conversion can both fail inside a callback.
function withHandle<T>(handle: QuickJSHandle, read: (handle: QuickJSHandle) => T): T {
  try {
    return read(handle)
  } finally {
    handle.dispose()
  }
}

export class Scripts {
  readonly errors: ScriptError[] = []
  readonly messages: ConsoleMessage[] = []
  readonly #context: QuickJSContext
  readonly #view: View
  readonly #dom: ScriptDOM
  readonly #dispatch: QuickJSHandle
  readonly #serialize: QuickJSHandle
  readonly #timeout: number
  readonly #timers = new Map<number, Timer>()
  readonly #frames = new Set<number>()
  readonly #pending = new Set<Evaluation>()
  readonly #started = performance.now()
  #deadline = Infinity
  #remaining = 0
  #operations = 0
  #active = true
  #closed = false
  #depth = 0

  static async create(view: View, options: Required<JavaScriptOptions>) {
    const context = (await getQuickJS()).newContext()
    try {
      const scripts = new Scripts(context, view, options)
      // The initial about:blank document can be scripted without a navigation.
      scripts.#notify({ init: true })
      return scripts
    } catch (error) {
      context.dispose()
      throw error
    }
  }
  private constructor(context: QuickJSContext, view: View, options: Required<JavaScriptOptions>) {
    this.#context = context
    this.#view = view
    this.#timeout = options.timeoutMs
    this.#dom = new ScriptDOM(view, (payload) => this.#notify(payload))
    context.runtime.setMemoryLimit(options.memoryLimitBytes)
    context.runtime.setMaxStackSize(512 * 1024)
    context.runtime.setInterruptHandler(() => this.#closed || performance.now() >= this.#deadline)
    const bootstrap = "(" + installWindow.toString() + ")"
    const storage = "(" + installStorage.toString() + ")"
    const canvas = view.canvasEnabled ? canvasBootstrap() : "undefined"
    const animations = view.animations ? animationBootstrap() : "undefined"
    const fonts = view.fontLoading ? fontsBootstrap() : "undefined"
    const source =
      "bridge=>" + bootstrap + "(bridge," + storage + "," + canvas + "," + animations + "," + fonts + ")"
    const install = this.#take(context.evalCode(source, "browser-window.js", { type: "global" }))
    const bridge = context.newFunction("DOM", (payload) => {
      try {
        if (context.typeof(payload) !== "string") throw new TypeError("Expected a message")
        const json = context.getString(payload)
        this.#charge(json)
        const [op, id, args] = JSON.parse(json)
        if (typeof op !== "string" || !Number.isSafeInteger(id) || !Array.isArray(args))
          throw new TypeError("Invalid DOM request")
        const result = JSON.stringify({ value: this.#request(op, id, args) })
        this.#charge(result)
        return context.newString(result)
      } catch (error) {
        const { message, name } = asError(error)
        return context.newString(JSON.stringify({ error: message.slice(0, 2048), name }))
      }
    })
    try {
      this.#dispatch = this.#take(context.callFunction(install, context.undefined, bridge))
    } finally {
      bridge.dispose()
      install.dispose()
    }
    try {
      this.#serialize = this.#take(context.evalCode("JSON.stringify", "serialize.js"))
    } catch (error) {
      this.#dispatch.dispose()
      throw error
    }
  }
  #charge(json: string) {
    if (this.#closed || performance.now() >= this.#deadline) throw new Error("JavaScript execution timed out")
    this.#remaining -= Buffer.byteLength(json)
    if (this.#remaining < 0 || ++this.#operations > 40000) throw new RangeError("Script DOM budget exhausted")
  }
  #failure(handle: QuickJSHandle) {
    const ctx = this.#context
    return withHandle(handle, (h) => {
      const message = ctx.getString(h)
      if (message === "InternalError: interrupted" || performance.now() >= this.#deadline)
        return new Error("JavaScript execution timed out after " + this.#timeout + " ms")
      const stack =
        ctx.typeof(h) === "object" && message !== "null"
          ? withHandle(ctx.getProp(h, "stack"), (value) =>
              ctx.typeof(value) === "string" ? ctx.getString(value).slice(0, 8192) : undefined,
            )
          : undefined
      return new GuestError(message.slice(0, 4096) || "JavaScript exception", stack)
    })
  }
  #take(result: ReturnType<QuickJSContext["evalCode"]>) {
    if (result.error) throw this.#failure(result.error)
    return result.value
  }
  #report(error: unknown, url = this.#view.document.URL) {
    if (this.errors.length >= 100) return
    const entry: ScriptError = { url, message: asError(error).message.slice(0, 4096) }
    if (error instanceof GuestError && error.guestStack) entry.stack = error.guestStack
    this.errors.push(entry)
  }
  #request(op: string, id: number, args: unknown[]) {
    const [a, b, c] = args
    switch (op) {
      case "storage":
        return this.#view.storage.request(a, b, c, args[3])
      case "now":
        return this.#view.animations?.currentTime ?? performance.now() - this.#started
      case "report":
        this.#report(new Error(String(a)))
        return
      case "log": {
        if (this.messages.length === 100) this.messages.shift()
        if (a === "log" || a === "warn" || a === "info" || a === "debug" || a === "error")
          this.messages.push({ level: a, message: String(b).slice(0, 4096) })
        return
      }
      case "schedule": {
        if (this.#timers.size + this.#frames.size >= 256) throw new RangeError("Script timer limit reached")
        if (args[3] && this.#view.animations) {
          this.#frames.add(Number(a))
          return
        }
        const delay = Math.max(c ? 4 : 0, Math.min(2147483647, Number(b) || 0))
        const timer = { delay, remaining: delay, due: 0, repeat: !!c }
        const key = Number(a)
        this.#timers.set(key, timer)
        this.#arm(key, timer)
        return
      }
      case "clear": {
        const key = Number(a)
        this.#frames.delete(key)
        clearTimeout(this.#timers.get(key)?.handle)
        this.#timers.delete(key)
        return
      }
      default:
        return this.#dom.run(op, id, args)
    }
  }
  frame(time: number) {
    for (const key of [...this.#frames]) {
      if (this.#frames.delete(key)) this.#notify({ timer: key, time })
    }
  }
  #arm(key: number, timer: Timer) {
    if (!this.#active || this.#closed) return
    timer.due = performance.now() + timer.remaining
    timer.handle = setTimeout(() => {
      if (!this.#active || this.#closed) return
      if (!timer.repeat) this.#timers.delete(key)
      timer.remaining = timer.delay
      this.#notify({ timer: key, time: performance.now() - this.#started })
      if (timer.repeat && this.#timers.has(key)) this.#arm(key, timer)
    }, timer.remaining)
    timer.handle.unref()
  }

  setActive(active: boolean) {
    if (this.#active === active || this.#closed) return
    this.#active = active
    if (!active) this.#cancelPending("Document navigated")
    for (const [key, timer] of this.#timers) {
      if (active) this.#arm(key, timer)
      else {
        clearTimeout(timer.handle)
        timer.remaining = Math.max(0, timer.due - performance.now())
      }
    }
  }

  #turn<T>(run: () => T): T {
    if (this.#closed) throw new Error("Document is closed")
    if (this.#depth >= 20) throw new RangeError("Nested script event limit reached")
    const root = this.#depth++ === 0
    if (root) {
      this.#deadline = performance.now() + this.#timeout
      this.#remaining = 8 * 1024 * 1024
      this.#operations = 0
    }
    try {
      try {
        return run()
      } finally {
        // Each top-level script ends with a microtask checkpoint, even on throw.
        if (root && !this.#closed) {
          this.#jobs()
          this.#settle()
        }
      }
    } finally {
      this.#depth--
      if (root) {
        this.#deadline = Infinity
        if (this.#closed) this.#dispose()
      }
    }
  }
  #jobs() {
    const runtime = this.#context.runtime
    while (runtime.hasPendingJob()) {
      if (performance.now() >= this.#deadline) throw new Error("JavaScript microtasks timed out")
      const jobs = runtime.executePendingJobs(64)
      if (jobs.error) throw this.#failure(jobs.error)
    }
  }
  #notify(payload: object) {
    if (this.#closed || !this.#active) return 0
    try {
      return this.#turn(() => {
        const ctx = this.#context
        const json = ctx.newString(JSON.stringify(payload))
        try {
          return this.#take(ctx.callFunction(this.#dispatch, ctx.undefined, json)).consume((h) =>
            ctx.getNumber(h),
          )
        } finally {
          json.dispose()
        }
      })
    } catch (error) {
      if (!this.#closed) this.#report(error)
      return 0
    }
  }
  #run(code: string, url: string) {
    if (Buffer.byteLength(code) > 8 * 1024 * 1024) throw new RangeError("Script source exceeds 8 MiB")
    return this.#take(this.#context.evalCode(code, url, { type: "global" }))
  }
  load(sources: Map<Element, ScriptSource>, signal: AbortSignal) {
    const doc = this.#view.document,
      win = doc.defaultView!
    const scripts = Array.from(doc.scripts).filter(classicScript)
    this.#dom.readyState = "loading"
    const deferred = (el: HTMLScriptElement) => el.hasAttribute("src") && el.defer && !el.async
    scripts.sort((a, b) => Number(deferred(a)) - Number(deferred(b)))
    const deadline = performance.now() + Math.max(2000, this.#timeout)
    for (const [index, element] of scripts.entries()) {
      signal.throwIfAborted()
      if (index >= 256 || performance.now() > deadline) {
        this.#report(new Error("Page script execution limit reached"))
        break
      }
      if (!element.isConnected) continue
      const external = element.hasAttribute("src")
      const asset = sources.get(element)
      const source = external ? asset?.code : element.textContent
      if (source == null) {
        element.dispatchEvent(new win.Event("error"))
        continue
      }
      const url = asset?.url ?? doc.URL + "#script-" + (index + 1)
      if (deferred(element)) this.#dom.readyState = "interactive"
      this.#dom.currentScript = element
      try {
        this.#turn(() => this.#run(source, url).dispose())
      } catch (error) {
        this.#report(error, url)
      } finally {
        this.#dom.currentScript = null
      }
      if (external) element.dispatchEvent(new win.Event("load"))
    }
    this.#dom.readyState = "interactive"
    doc.dispatchEvent(new win.Event("DOMContentLoaded", { bubbles: true }))
    this.#dom.readyState = "complete"
    win.dispatchEvent(new win.Event("load"))
  }
  #result(value: QuickJSHandle): unknown {
    const ctx = this.#context
    if (ctx.typeof(value) === "undefined") return undefined
    return withHandle(this.#take(ctx.callFunction(this.#serialize, ctx.undefined, value)), (h) => {
      if (ctx.typeof(h) !== "string") throw new TypeError("Expected a JSON-compatible result")
      const json = ctx.getString(h)
      this.#charge(json)
      return JSON.parse(json)
    })
  }
  #settle() {
    for (const task of this.#pending) {
      const state = this.#context.getPromiseState(task.value)
      if (state.type === "pending") continue
      try {
        if (state.type === "rejected") throw this.#failure(state.error)
        if (state.notAPromise) task.resolve(this.#result(task.value))
        else task.resolve(withHandle(state.value, (h) => this.#result(h)))
      } catch (error) {
        task.reject(asError(error))
      } finally {
        this.#finish(task)
      }
    }
  }
  #finish(task: Evaluation) {
    if (!this.#pending.delete(task)) return
    clearTimeout(task.timeout)
    task.value.dispose()
  }
  evaluate(source: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let task: Evaluation | undefined
      try {
        this.#turn(() => {
          const value = this.#run(source, "evaluate.js")
          // A synchronous host listener can close the page or traverse history.
          if (this.#closed || !this.#active) {
            value.dispose()
            throw new Error(this.#closed ? "Document is closed" : "Document navigated")
          }
          const timeout = setTimeout(() => {
            this.#finish(task!)
            reject(new Error("JavaScript promise timed out after " + this.#timeout + " ms"))
          }, this.#timeout)
          task = { value, resolve, reject, timeout }
          this.#pending.add(task)
        })
      } catch (error) {
        if (task && this.#pending.has(task)) this.#finish(task)
        reject(error)
      }
    })
  }
  #cancelPending(message: string) {
    for (const task of this.#pending) {
      this.#finish(task)
      task.reject(new Error(message))
    }
  }
  close() {
    if (this.#closed) return
    this.#closed = true
    for (const timer of this.#timers.values()) clearTimeout(timer.handle)
    this.#timers.clear()
    this.#frames.clear()
    this.#cancelPending("Document is closed")
    this.#dom.close()
    if (!this.#depth) this.#dispose()
  }
  #dispose() {
    this.#serialize.dispose()
    this.#dispatch.dispose()
    this.#context.dispose()
  }
}
