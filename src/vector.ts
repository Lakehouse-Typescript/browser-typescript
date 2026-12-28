import { createCanvas, ImageData, type Canvas } from "@napi-rs/canvas"
import { peer } from "./peers.js"
import { prepareImage } from "./resource-image.js"
import type { AssetError } from "./resource-options.js"
import type { Box } from "./types.js"
import type { Style } from "./style.js"

type Size = { width: number; height: number }
interface Artwork {
  toPicture(size: Size): unknown
  toImage(size: Size): { readPixels(): Uint8ClampedArray }
}
interface SVGPackage {
  parseSVG(source: string): Artwork
}
const parser = () => peer<SVGPackage>("svg-typescript").parseSVG

// Intrinsic dimensions come from the prepared resource. Screen and canvas
// consumers can request pixels at different sizes, while print uses a picture.
export class Vector {
  readonly #art: Artwork
  #picture?: Size & { value: unknown }
  #bitmap?: Canvas
  #inline?: Vector
  #error?: AssetError
  constructor(
    readonly source: string,
    readonly width: number,
    readonly height: number,
  ) {
    this.#art = parser()(source)
  }
  update(box: Box, styles: Map<Element, Style>, errors: AssetError[]) {
    // A live edit can temporarily leave a viewBox or a local reference invalid.
    // Report it once per image and retry on the next layout.
    const element = box.element
    try {
      const { bytes } = prepareImage(new Uint8Array(), element.ownerDocument, element, styles)
      const source = new TextDecoder().decode(bytes)
      if (source !== this.source) {
        if (source !== this.#inline?.source) {
          const next = new Vector(source, this.width, this.height)
          next.picture(box.content.width, box.content.height)
          this.#inline = next
        }
        box.image = this.#inline
      }
      if (this.#error) {
        const index = errors.indexOf(this.#error)
        if (index >= 0) errors.splice(index, 1)
        this.#error = undefined
      }
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof RangeError || error instanceof TypeError))
        throw error
      box.image = undefined
      if (!this.#error) errors.push((this.#error = { url: "inline SVG", message: error.message }))
      else this.#error.message = error.message
    }
  }
  picture(width: number, height: number) {
    if (this.#picture?.width !== width || this.#picture.height !== height)
      this.#picture = { width, height, value: this.#art.toPicture({ width, height }) }
    return this.#picture.value
  }
  raster(width: number, height: number) {
    width = Math.max(1, Math.ceil(width))
    height = Math.max(1, Math.ceil(height))
    if (width > 16384 || height > 16384 || width * height > 16777216)
      throw new RangeError("SVG exceeds pixel limit")
    if (this.#bitmap?.width === width && this.#bitmap.height === height) return this.#bitmap
    const pixels = this.#art.toImage({ width, height }).readPixels()
    const canvas = createCanvas(width, height)
    canvas.getContext("2d").putImageData(new ImageData(pixels, width, height), 0, 0)
    this.#bitmap = canvas
    return canvas
  }
}
export function bindVector(box: Box, styles: Map<Element, Style>, errors: AssetError[]) {
  if (
    box.image instanceof Vector &&
    box.element.localName === "svg" &&
    box.content.width > 0 &&
    box.content.height > 0
  )
    box.image.update(box, styles, errors)
}
export function requireSVG() {
  parser()
}
