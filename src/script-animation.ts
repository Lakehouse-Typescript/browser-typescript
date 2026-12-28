import type { AnimationHandle } from "./public.js"
import type { View } from "./view.js"

// The timeline owns animations. Scripts receive opaque document-local IDs,
// matching the identity of an animation obtained from either DOM entry point.
export class AnimationBridge {
  readonly #handles: AnimationHandle[] = []
  readonly #ids = new WeakMap<AnimationHandle, number>()
  constructor(
    readonly view: View,
    readonly nodeId: (node: Node | null | undefined) => number | null,
  ) {}
  #id(handle: AnimationHandle) {
    const found = this.#ids.get(handle)
    if (found) return found
    if (this.#handles.length >= 2048) throw new RangeError("Animation handle limit reached")
    const id = this.#handles.push(handle)
    this.#ids.set(handle, id)
    return id
  }
  run(target: Node, op: string, args: unknown[]) {
    const timeline = this.view.animations
    if (!timeline) throw new Error("Enable animations to use the document timeline")
    if (op === "time") return timeline.currentTime
    const [id, value, option] = args
    const timing = (value: unknown) =>
      typeof value === "object" && value !== null && Reflect.get(value, "iterations") === "Infinity"
        ? { ...value, iterations: Infinity }
        : value
    if (op === "list" || op === "create") {
      const element = target instanceof this.view.dom.window.Element ? target : undefined
      if (op === "list") return this.view.getAnimations(element).map((item) => this.#id(item))
      if (!element) throw new TypeError("Expected an element")
      if (this.#handles.length >= 2048) throw new RangeError("Animation handle limit reached")
      return this.#id(
        this.view.animate(
          element,
          id as Keyframe[] | PropertyIndexedKeyframes,
          timing(value) as KeyframeAnimationOptions | number,
        ),
      )
    }
    const item = typeof id === "number" && Number.isInteger(id) ? this.#handles[id - 1] : undefined
    if (!item) throw new TypeError("Unknown animation")
    switch (op) {
      case "read":
        if (
          value === "currentTime" ||
          value === "startTime" ||
          value === "playState" ||
          value === "playbackRate" ||
          value === "pending" ||
          value === "id" ||
          value === "animationName"
        )
          return item[value]
        break
      case "write":
        if (value === "currentTime" || value === "startTime") {
          item[value] = option === null ? null : Number(option)
          return
        }
        if (value === "playbackRate") {
          item.playbackRate = Number(option)
          return
        }
        if (value === "id") {
          item.id = String(option)
          return
        }
        break
      case "target":
        return this.nodeId(item.effect.target)
      case "play":
      case "reverse":
      case "pause":
      case "finish":
      case "cancel":
        item[op]()
        return
      case "updatePlaybackRate":
        item.updatePlaybackRate(Number(value))
        return
      case "getTiming":
      case "getComputedTiming": {
        const timing = item.effect[op]()
        return Object.fromEntries(
          Object.entries(timing).map(([key, v]) => [key, v === Infinity ? "Infinity" : v]),
        )
      }
      case "getKeyframes":
        return item.effect.getKeyframes()
      case "setKeyframes":
        item.effect.setKeyframes(value as Keyframe[] | PropertyIndexedKeyframes)
        return
      case "updateTiming":
        item.effect.updateTiming(timing(value) as OptionalEffectTiming)
        return
    }
    throw new TypeError("Unknown animation operation")
  }
}

export function animationBootstrap() {
  return "(" + guestAnimations.toString() + ")"
}

function guestAnimations(
  proto: object,
  call: (op: string, id: number, ...args: unknown[]) => unknown,
  targetId: (target: object) => number,
  node: (id: number | null) => object | null,
) {
  const handles = new Map<number, Animation>()
  const timeline = {
    get currentTime() {
      return call("animation", 1, "time")
    },
  }
  const timing = (value: unknown) =>
    value && typeof value === "object" && "iterations" in value && value.iterations === Infinity
      ? { ...value, iterations: "Infinity" }
      : value
  function decode(input: unknown) {
    return Object.fromEntries(
      Object.entries(input as object).map(([key, v]) => [key, v === "Infinity" ? Infinity : v]),
    )
  }
  class Animation {
    readonly effect
    readonly timeline = timeline
    constructor(id: number) {
      const invoke = (method: string, ...args: unknown[]) => call("animation", 1, method, id, ...args)
      this.effect = {
        get target() {
          return node(invoke("target") as number | null)
        },
        getTiming: () => decode(invoke("getTiming")),
        getComputedTiming: () => decode(invoke("getComputedTiming")),
        getKeyframes: () => invoke("getKeyframes"),
        setKeyframes: (frames: unknown) => invoke("setKeyframes", frames),
        updateTiming: (options: unknown = {}) => invoke("updateTiming", timing(options)),
      }
      for (const key of [
        "playState",
        "pending",
        "animationName",
        "currentTime",
        "playbackRate",
        "startTime",
        "id",
      ]) {
        Object.defineProperty(this, key, {
          get: () => invoke("read", key),
          set: ["playState", "pending", "animationName"].includes(key)
            ? undefined
            : (value: unknown) => invoke("write", key, value),
        })
      }
      for (const key of ["play", "pause", "reverse", "cancel", "finish", "updatePlaybackRate"])
        Object.defineProperty(this, key, { value: (...args: unknown[]) => invoke(key, ...args) })
    }
  }
  function animation(id: number) {
    if (!handles.has(id)) handles.set(id, new Animation(id))
    return handles.get(id)!
  }
  Object.defineProperties(proto, {
    animate: {
      value: function (frames: unknown, options: unknown = {}) {
        return animation(call("animation", targetId(this), "create", frames, timing(options)) as number)
      },
    },
    getAnimations: {
      value: function () {
        return (call("animation", targetId(this), "list") as number[]).map(animation)
      },
    },
  })
  Object.defineProperty(node(1)!, "timeline", { value: timeline })
  Object.assign(globalThis, { Animation })
}
