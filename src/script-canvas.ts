import type { View } from "./view.js"
import { loadCanvas } from "./renderers.js"

const paths = "moveTo lineTo rect roundRect arc arcTo ellipse bezierCurveTo quadraticCurveTo closePath".split(
  " ",
)
const methods =
  "save restore reset beginPath fill stroke clip fillRect strokeRect clearRect translate rotate scale transform setTransform resetTransform getTransform fillText strokeText measureText setLineDash getLineDash isPointInPath isPointInStroke drawImage getImageData putImageData createLinearGradient createRadialGradient createConicGradient createPattern"
    .split(" ")
    .concat(paths)
const properties =
  "fillStyle strokeStyle lineWidth lineCap lineJoin lineDashOffset miterLimit globalAlpha globalCompositeOperation font fontKerning textAlign textBaseline direction letterSpacing wordSpacing shadowBlur shadowColor shadowOffsetX shadowOffsetY imageSmoothingEnabled imageSmoothingQuality filter".split(
    " ",
  )

export class CanvasBridge {
  readonly #objects: object[] = []
  constructor(
    readonly view: View,
    readonly resolve: (id: unknown) => Node,
  ) {}
  #store(value: object) {
    if (this.#objects.length >= 2048) throw new RangeError("Canvas resource limit reached")
    return this.#objects.push(value)
  }
  #object(id: unknown) {
    if (typeof id !== "number" || !Number.isInteger(id) || !this.#objects[id - 1])
      throw new TypeError("Unknown canvas resource")
    return this.#objects[id - 1]
  }
  run(node: Node, key: string, args: unknown[]) {
    if (!this.view.canvasEnabled) throw new Error("Enable canvas to use 2D drawing")
    const win = this.view.dom.window
    if (key === "path") {
      const { Path2D } = loadCanvas()
      const source = args[0]
      const input =
        typeof source === "number" ? this.#object(source) : source == null ? undefined : String(source)
      if (typeof input === "object" && !(input instanceof Path2D)) throw new TypeError("Expected a path")
      return this.#store(new Path2D(input))
    }
    if (key === "resource") {
      const [id, method, ...params] = args
      if (
        typeof method !== "string" ||
        !(
          paths.includes(method) ||
          method === "addColorStop" ||
          method === "setTransform" ||
          method === "addPath"
        )
      )
        throw new TypeError("Unsupported canvas resource method")
      const target = this.#object(id)
      if (method === "addPath") params[0] = this.#object(params[0])
      Reflect.apply(Reflect.get(target, method), target, params)
      return
    }
    if (!(node instanceof win.HTMLCanvasElement)) throw new TypeError("Expected a canvas element")
    if (key === "url") return node.toDataURL()
    const ctx = node.getContext("2d")
    if (key === "context") return !!ctx
    if (!ctx) throw new Error("Expected a 2D context")
    if (key === "set" || key === "get") {
      const [name, value] = args
      if (typeof name !== "string" || !properties.includes(name)) throw new Error("Unknown canvas property")
      if (key === "get") {
        const raw = Reflect.get(ctx, name)
        if (typeof raw === "object" && raw !== null) return { resource: this.#objects.indexOf(raw) + 1 }
        return raw
      }
      Reflect.set(
        ctx,
        name,
        typeof value === "object" && value !== null ? this.#object(Reflect.get(value, "resource")) : value,
      )
      return
    }
    if (!methods.includes(key)) throw new TypeError("Unsupported 2D operation")
    if (key === "getImageData" && Math.abs(Number(args[2]) * Number(args[3])) > 256 * 1024)
      throw new RangeError("Read up to 262144 canvas pixels at a time")
    if (key === "drawImage" || key === "createPattern") {
      const source = this.resolve(args[0])
      if (!(source instanceof win.HTMLCanvasElement || source instanceof win.HTMLImageElement))
        throw new TypeError("Expected an image or canvas")
      args[0] = source
    }
    if (key === "putImageData") {
      const { width, height, data } = args[0] as { width: number; height: number; data: number[] }
      if (!Array.isArray(data) || data.length > 1024 * 1024 || data.length !== width * height * 4)
        throw new RangeError("Invalid image data")
      args[0] = { width, height, data: Uint8ClampedArray.from(data) }
    }
    if (
      ["fill", "stroke", "clip", "isPointInPath", "isPointInStroke"].includes(key) &&
      args[0] &&
      typeof args[0] === "object"
    )
      args[0] = this.#object(Reflect.get(args[0], "resource"))
    const result = Reflect.apply(Reflect.get(ctx, key), ctx, args)
    if (key === "getImageData") {
      const { width, height, data } = result as ImageData
      return { width, height, data: Array.from(data) }
    }
    if (key.startsWith("create") && result) return this.#store(result as object)
    if (["getTransform", "measureText", "getLineDash", "isPointInPath", "isPointInStroke"].includes(key))
      return result
    return undefined
  }
}

// Pass the same vocabulary into the guest without exposing host objects.
export function canvasBootstrap() {
  return "(" + guestCanvas.toString() + ").bind(null," + JSON.stringify({ paths, methods, properties }) + ")"
}

function guestCanvas(
  names: { paths: string[]; methods: string[]; properties: string[] },
  proto: object,
  call: (op: string, id: number, ...args: unknown[]) => unknown,
  targetId: (node: object) => number,
) {
  const contexts = new WeakMap<object, object>()
  const resources = new Map<number, object>()
  const refs = new WeakMap<object, number>()
  const message = (node: object, op: string, ...args: unknown[]) =>
    call("canvas", targetId(node), op, ...args)
  function register(value: object, ref: number) {
    refs.set(value, ref)
    resources.set(ref, value)
  }
  class Gradient {
    addColorStop(offset: number, color: string) {
      call("canvas", 1, "resource", refs.get(this), "addColorStop", offset, color)
    }
  }
  class Pattern {
    setTransform(matrix: object) {
      call("canvas", 1, "resource", refs.get(this), "setTransform", matrix)
    }
  }
  class Path {
    constructor(source?: string | Path) {
      register(this, call("canvas", 1, "path", source instanceof Path ? refs.get(source) : source) as number)
    }
    addPath(source: Path, transform?: object) {
      call("canvas", 1, "resource", refs.get(this), "addPath", refs.get(source), transform ?? {})
    }
  }
  for (const key of names.paths)
    Object.defineProperty(Path.prototype, key, {
      value: function (...args: unknown[]) {
        call("canvas", 1, "resource", refs.get(this), key, ...args)
      },
    })
  class Pixels {
    readonly width: number
    readonly height: number
    readonly data: Uint8ClampedArray
    constructor(first: number | Uint8ClampedArray, width: number, height?: number) {
      this.width = typeof first === "number" ? first : width
      this.height = typeof first === "number" ? width : (height ?? first.length / (4 * width))
      const n = this.width * this.height * 4
      if (![this.width, this.height].every((v) => Number.isInteger(v) && v > 0) || n > 1024 * 1024)
        throw new RangeError("Invalid canvas pixel dimensions")
      this.data = typeof first === "number" ? new Uint8ClampedArray(n) : first
      if (this.data.length !== n) throw new RangeError("Expected RGBA bytes")
    }
  }
  class Context {
    constructor(readonly canvas: object) {}
    createImageData(w: number | Pixels, h: number) {
      return typeof w === "number" ? new Pixels(w, h) : new Pixels(w.width, w.height)
    }
  }
  for (const key of names.properties)
    Object.defineProperty(Context.prototype, key, {
      get() {
        const value = message(this.canvas, "get", key)
        return value && typeof value === "object" && "resource" in value && typeof value.resource === "number"
          ? resources.get(value.resource)
          : value
      },
      set(value) {
        message(this.canvas, "set", key, refs.has(value) ? { resource: refs.get(value) } : value)
      },
    })
  for (const key of names.methods)
    Object.defineProperty(Context.prototype, key, {
      value: function (this: Context, ...args: unknown[]) {
        if (key === "drawImage" || key === "createPattern") args[0] = targetId(args[0] as object)
        if (args[0] instanceof Path) args[0] = { resource: refs.get(args[0]) }
        if (key === "putImageData") {
          const { width, height, data } = args[0] as Pixels
          args[0] = { width, height, data: Array.from(data) }
        }
        const result = message(this.canvas, key, ...args)
        if (key === "getImageData") {
          const { data, width, height } = result as { data: number[]; width: number; height: number }
          return new Pixels(Uint8ClampedArray.from(data), width, height)
        }
        if (key.startsWith("create") && typeof result === "number") {
          const resource = key === "createPattern" ? new Pattern() : new Gradient()
          register(resource, result)
          return resource
        }
        return result
      },
    })
  Object.defineProperties(proto, {
    getContext: {
      value: function (type: string) {
        if (type !== "2d") return null
        if (!contexts.has(this)) {
          if (!message(this, "context")) return null
          contexts.set(this, new Context(this))
        }
        return contexts.get(this)
      },
    },
    toDataURL: {
      value: function () {
        return message(this, "url")
      },
    },
  })
  Object.assign(globalThis, {
    ImageData: Pixels,
    Path2D: Path,
    CanvasRenderingContext2D: Context,
    CanvasGradient: Gradient,
    CanvasPattern: Pattern,
  })
}
