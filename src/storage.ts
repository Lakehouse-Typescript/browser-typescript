import type { DOMWindow } from "jsdom"

const quota = 5_000_000

interface Area {
  values: Map<string, string>
  size: number
}
export type StorageAreas = Map<string, Area>
type Request = (name: string, action: string, key?: string | number, value?: string) => unknown

// Each history document has a handle to its tab and browser stores. Detach the
// handle when that document is discarded, without clearing other live tabs.
export class DocumentStorage {
  readonly #origin?: string
  readonly #Exception: typeof DOMException
  #areas?: { localStorage: StorageAreas; sessionStorage: StorageAreas }

  constructor(window: DOMWindow, localStorage: StorageAreas, sessionStorage: StorageAreas) {
    const { protocol, origin } = window.location
    if (protocol === "http:" || protocol === "https:") this.#origin = origin
    this.#Exception = window.DOMException
    this.#areas = { localStorage, sessionStorage }
    installStorage(window, this.request.bind(this))
  }

  close() {
    this.#areas = undefined
  }

  request(name: unknown, action: unknown, key?: unknown, value?: unknown): unknown {
    if (!this.#areas) throw new this.#Exception("Document is closed", "InvalidStateError")
    if (!this.#origin) throw new this.#Exception("Storage requires an HTTP or HTTPS origin", "SecurityError")
    if (name !== "localStorage" && name !== "sessionStorage") throw new TypeError("Unknown storage area")
    if (action === "check") return quota
    const areas = this.#areas[name]
    const area = areas.get(this.#origin)
    const values = area?.values
    switch (action) {
      case "length":
        return values?.size ?? 0
      case "keys":
        return values ? [...values.keys()] : []
      case "key": {
        const index = Number(key) >>> 0
        if (!values || index >= values.size) return null
        let i = 0
        for (const name of values.keys()) if (i++ === index) return name
        return null
      }
      case "getItem":
        return values?.get(String(key)) ?? null
      case "clear":
        areas.delete(this.#origin)
        return
      case "removeItem": {
        const k = String(key)
        const previous = values?.get(k)
        if (area && previous !== undefined) {
          area.values.delete(k)
          area.size -= k.length + previous.length
          if (!area.values.size) areas.delete(this.#origin)
        }
        return
      }
      case "setItem": {
        const k = String(key),
          v = String(value)
        const previous = values?.get(k)
        // Count UTF-16 code units, including key names, before mutating the area.
        const size = (area?.size ?? 0) + v.length + (previous === undefined ? k.length : -previous.length)
        if (size > quota) throw new this.#Exception("Storage quota exceeded", "QuotaExceededError")
        if (area) {
          area.values.set(k, v)
          area.size = size
        } else areas.set(this.#origin, { values: new Map([[k, v]]), size })
        return
      }
      default:
        throw new TypeError("Unknown storage operation")
    }
  }
}

// This function also runs in the guest. Only strings, unsigned indices and
// lists of keys cross the bridge. Each realm has its own Storage prototype.
export function installStorage(window: object, request: Request) {
  const areas = new WeakMap<object, string>()
  function invoke(target: object, action: string, key?: string | number, value?: string) {
    const name = areas.get(target)
    if (!name) throw new TypeError("Illegal invocation")
    return request(name, action, key, value)
  }
  function string(value: unknown) {
    if (typeof value === "symbol") throw new TypeError("Cannot convert a Symbol value to a string")
    return String(value)
  }
  class Storage {
    constructor() {
      throw new TypeError("Illegal constructor")
    }
    get length() {
      return invoke(this, "length")
    }
    clear() {
      invoke(this, "clear")
    }
    key(index: number) {
      if (!arguments.length) throw new TypeError("key requires an index")
      return invoke(this, "key", index >>> 0)
    }
    getItem(key: string) {
      if (!arguments.length) throw new TypeError("getItem requires a key")
      return invoke(this, "getItem", string(key))
    }
    setItem(key: string, value: string) {
      if (arguments.length < 2) throw new TypeError("setItem requires a key and value")
      invoke(this, "setItem", string(key), string(value))
    }
    removeItem(key: string) {
      if (!arguments.length) throw new TypeError("removeItem requires a key")
      invoke(this, "removeItem", string(key))
    }
  }
  for (const key of ["length", "clear", "key", "getItem", "setItem", "removeItem"])
    Object.defineProperty(Storage.prototype, key, { enumerable: true })
  Object.defineProperty(Storage.prototype, Symbol.toStringTag, { value: "Storage", configurable: true })
  Object.defineProperty(window, "Storage", { value: Storage, writable: true, configurable: true })
  for (const name of ["localStorage", "sessionStorage"]) {
    const target = Object.create(Storage.prototype)
    const named = (key: PropertyKey): key is string => typeof key === "string" && !(key in target)
    const storage = new Proxy(target, {
      get(target, key, receiver) {
        return named(key) ? (request(name, "getItem", key) ?? undefined) : Reflect.get(target, key, receiver)
      },
      set(target, key, value) {
        if (typeof key !== "string") return Reflect.set(target, key, value)
        request(name, "setItem", key, string(value))
        return true
      },
      has(target, key) {
        return named(key) ? request(name, "getItem", key) !== null : Reflect.has(target, key)
      },
      deleteProperty(target, key) {
        if (!named(key)) return Reflect.deleteProperty(target, key)
        request(name, "removeItem", key)
        return true
      },
      ownKeys(target) {
        return [...Reflect.ownKeys(target), ...(request(name, "keys") as string[]).filter(named)]
      },
      getOwnPropertyDescriptor(target, key) {
        if (!named(key)) return Reflect.getOwnPropertyDescriptor(target, key)
        const value = request(name, "getItem", key)
        return value === null ? undefined : { value, configurable: true, enumerable: true, writable: true }
      },
    })
    areas.set(storage, name)
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable: true,
      get() {
        request(name, "check")
        return storage
      },
    })
  }
}
