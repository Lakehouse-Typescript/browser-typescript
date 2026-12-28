import { createCanvas, ImageData, type Canvas } from "@napi-rs/canvas"
import { peer } from "./peers.js"
import { Vector } from "./vector.js"
import type { ImageAsset } from "./types.js"
import type { View } from "./view.js"

interface Bitmap {
  width: number
  height: number
  version: number
  resize(w: number, h: number): void
  readPixels(): Uint8ClampedArray
  getContext(name: "2d"): CanvasRenderingContext2D
  toDataURL(): string
  toBuffer(): Uint8Array
}
interface CanvasPackage {
  createCanvas(width: number, height: number, options: { owner: HTMLCanvasElement }): Bitmap
  CanvasRenderingContext2D: unknown
  CanvasGradient: unknown
  CanvasPattern: unknown
  Path2D: unknown
  ImageData: unknown
}
interface Entry {
  source: Bitmap
  context: CanvasRenderingContext2D
  version: number
  canvas?: Canvas
  flush(): void
}

const surfaces = new WeakMap<Element, Entry>()
const maxPixels = 32 * 1024 * 1024
const checkSize = (w: number, h: number) => {
  if (w > 32768 || h > 32768 || w * h > maxPixels)
    throw new RangeError("Canvas exceeds 32,768 pixels per side or 32 Mi pixels")
}

// Canvas drawing updates pixels independently of layout and DOM mutations.
export function canvasVersion(element: Element) {
  return surfaces.get(element)?.source.version ?? -1
}

// Copy at the paint boundary only. A write can change the next screenshot
// without invalidating geometry or reusing a stale decoded Skia image.
export function canvasPixels(el: Element) {
  const entry = surfaces.get(el)
  if (!entry) return
  entry.flush()
  const source = entry.source
  const { width, height } = source
  if (!width || !height) return
  if (entry.version !== source.version || !entry.canvas) {
    const bitmap = createCanvas(width, height)
    bitmap.getContext("2d").putImageData(new ImageData(source.readPixels(), width, height), 0, 0)
    entry.canvas = bitmap
    entry.version = source.version
  }
  return entry.canvas
}

function imageSource(image: ImageAsset) {
  const { width, height } = image
  if (image instanceof Vector)
    return image.raster(width, height).getContext("2d").getImageData(0, 0, width, height)
  const context = createCanvas(width, height).getContext("2d")
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, width, height)
}

export function installCanvas(view: View) {
  const lib = peer<CanvasPackage>("canvas-typescript")
  const win = view.dom.window
  for (const name of [
    "CanvasRenderingContext2D",
    "CanvasGradient",
    "CanvasPattern",
    "Path2D",
    "ImageData",
  ] as const)
    Object.defineProperty(win, name, { value: lib[name], configurable: true, writable: true })
  const proto = win.HTMLCanvasElement.prototype
  let allocated = 0
  const maxDocument = 64 * 1024 * 1024
  const reserve = (el: HTMLCanvasElement, old = 0) => {
    checkSize(el.width, el.height)
    const size = el.width * el.height
    if (allocated - old + size > maxDocument) throw new RangeError("Document canvas budget exceeded")
    allocated += size - old
  }
  function backing(el: HTMLCanvasElement) {
    if (!(el instanceof win.HTMLCanvasElement)) throw new TypeError("Expected a canvas")
    const prior = surfaces.get(el)
    if (prior) {
      prior.flush()
      return prior
    }
    reserve(el)
    const source = lib.createCanvas(el.width, el.height, { owner: el })
    let dirty = false
    const observer = new win.MutationObserver(() => {
      dirty = true
    })
    observer.observe(el, { attributes: true, attributeFilter: ["width", "height"] })
    const ctx = source.getContext("2d")
    const entry: Entry = {
      source,
      context: ctx,
      version: -1,
      flush() {
        if (observer.takeRecords().length) dirty = true
        if (!dirty) return
        reserve(el, source.width * source.height)
        source.resize(el.width, el.height)
        entry.canvas = undefined
        dirty = false
      },
    }
    const methods = new Map<string | symbol, { method: unknown; bound: (...args: unknown[]) => unknown }>()
    // Host callers keep the same context identity after both kinds of resize,
    // including canvas.width = canvas.width and setAttribute("width", ...).
    entry.context = new Proxy(ctx, {
      get(target, key) {
        entry.flush()
        const value = Reflect.get(target, key, target)
        if (typeof value !== "function" || key === "constructor") return value
        const stored = methods.get(key)
        if (stored && stored.method === value) return stored.bound
        const bound = (...args: unknown[]) => {
          entry.flush()
          if (key === "drawImage" || key === "createPattern") {
            const input = args[0]
            if (input instanceof win.HTMLCanvasElement) backing(input)
            else if (input instanceof win.HTMLImageElement) {
              const image = view.assets.images.get(input)
              if (!image) throw new Error("Image is not loaded")
              args[0] = imageSource(image)
            }
          }
          return Reflect.apply(value, target, args)
        }
        methods.set(key, { method: value, bound })
        return bound
      },
      set(target, key, value) {
        entry.flush()
        return Reflect.set(target, key, value, target)
      },
    })
    surfaces.set(el, entry)
    return entry
  }
  Object.defineProperties(proto, {
    getContext: {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, type: string) {
        return type === "2d" ? backing(this).context : null
      },
    },
    toDataURL: {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement) {
        return backing(this).source.toDataURL()
      },
    },
    toBlob: {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, callback: BlobCallback) {
        const image = backing(this).source
        const blob =
          image.width && image.height
            ? new win.Blob([Uint8Array.from(image.toBuffer())], { type: "image/png" })
            : null
        win.setTimeout(() => callback(blob), 0)
      },
    },
  })
}
