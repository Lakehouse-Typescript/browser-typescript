import type { Shaper, ShapedRun } from "./text-layout.js"
import { peer } from "./peers.js"
import { readFileSync } from "node:fs"
import { createCanvas, type Canvas, type Image as NativeImage } from "@napi-rs/canvas"

// Keep the peer optional. The published declaration files and default renderer
// can both be used in a checkout with only the core dependencies installed.
type Point = readonly [number, number]
interface Path {
  fillType: "evenOdd" | "winding"
  moveTo(x: number, y: number): this
  lineTo(x: number, y: number): this
  close(): this
  addRect(rect: unknown): this
  addCircle(x: number, y: number, r: number): this
  arcTo(rect: unknown, start: number, sweep: number): this
}
interface RasterImage {
  makeShader(x: string, y: string, sampling: string): { withLocalMatrix(m: unknown): unknown }
  blur(sigma: number): RasterImage
}
interface Surface {
  width: number
  height: number
  readPixels(): Uint8ClampedArray
  getCanvas(): Drawing
  makeImageSnapshot(): RasterImage
  encodeToBytes(): Uint8Array
}
interface Drawing {
  save(): number
  saveLayerAlpha(alpha: number): number
  restore(): void
  resetMatrix(): void
  concat(matrix: unknown): void
  setMatrix(matrix: unknown): void
  getTotalMatrix(): { a: number; b: number; c: number; d: number; tx: number; ty: number }
  translate(x: number, y: number): void
  scale(x: number, y: number): void
  clipPath(path: Path, op: "intersect", antialias: boolean): void
  drawPath(path: Path, paint: object): void
  drawRect(rect: unknown, paint: object): void
  drawShapedText(layout: Shaper, runs: ShapedRun[], x: number, y: number, paint: object): void
  drawText(text: string, x: number, y: number, font: unknown, paint: object): void
  drawPicture(picture: unknown): void
  drawImage(image: RasterImage, x: number, y: number): void
  drawImageRect(image: RasterImage, src: unknown, dst: unknown, paint: object, sampling: string): void
}
interface Skia {
  Surface: new (width: number, height: number) => Surface
  Path: new () => Path
  Matrix: new (a: number, b: number, c: number, d: number, tx: number, ty: number) => unknown
  Shader: {
    linearGradient(start: Point, end: Point, colors: string[], options: { positions: number[] }): unknown
  }
  Image: { fromRGBA(width: number, height: number, data: Uint8ClampedArray): RasterImage }
  Typeface: { fromData(data: Uint8Array): unknown }
  Font: new (face: unknown, size: number) => { measureText(text: string): number }
  rect(x: number, y: number, width: number, height: number): unknown
}

let library: Skia | undefined
const faces = new Map<string | Uint8Array, unknown>()
const images = new WeakMap<NativeImage | Canvas, RasterImage>()
function loadSkia() {
  return (library ??= peer<Skia>("skia-typescript"))
}

class Gradient {
  readonly colors: string[] = []
  readonly positions: number[] = []
  constructor(
    readonly start: Point,
    readonly end: Point,
  ) {}
  addColorStop(offset: number, color: string) {
    this.positions.push(offset)
    this.colors.push(color)
  }
}
class Pattern {
  matrix: { a?: number; d?: number; e?: number; f?: number } = {}
  constructor(
    readonly image: RasterImage,
    readonly repeat: string,
  ) {}
  setTransform(m = {}) {
    this.matrix = m
  }
}

type Ink = string | Gradient | Pattern
type Radius = { x: number; y: number }
function state() {
  return {
    fill: "black" as Ink,
    stroke: "black",
    width: 1,
    cap: "butt",
    dash: [] as number[],
    filter: "none",
    smoothing: true,
  }
}

// The paint traversal and CSS geometry are common to both renderers. Paths,
// gradients, clips, opacity groups and glyph outlines are rasterized by the peer.
export class SkiaContext {
  readonly #s = loadSkia()
  readonly canvas: Surface
  readonly #drawing: Drawing
  readonly #stack: ReturnType<typeof state>[] = []
  #state = state()
  #path = new this.#s.Path()
  constructor(width: number, height: number) {
    this.canvas = new this.#s.Surface(width, height)
    this.#drawing = this.canvas.getCanvas()
  }

  save() {
    this.#stack.push({ ...this.#state })
    this.#drawing.save()
  }
  restore() {
    this.#state = this.#stack.pop()!
    this.#drawing.restore()
  }
  beginLayer(opacity: number) {
    this.#drawing.saveLayerAlpha(Math.round(opacity * 255))
  }
  endLayer() {
    this.#drawing.restore()
  }
  translate(x: number, y: number) {
    this.#drawing.translate(x, y)
  }
  scale(x: number, y: number) {
    this.#drawing.scale(x, y)
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.#drawing.concat(new this.#s.Matrix(a, b, c, d, e, f))
  }
  getTransform() {
    const { a, b, c, d, tx, ty } = this.#drawing.getTotalMatrix()
    return { a, b, c, d, e: tx, f: ty }
  }
  set fillStyle(value: Ink) {
    this.#state.fill = value
  }
  set strokeStyle(value: string) {
    this.#state.stroke = value
  }
  set lineWidth(value: number) {
    this.#state.width = value
  }
  set lineCap(value: string) {
    this.#state.cap = value
  }
  set filter(value: string) {
    this.#state.filter = value
  }
  set imageSmoothingEnabled(value: boolean) {
    this.#state.smoothing = value
  }
  setLineDash(dash: number[]) {
    this.#state.dash = dash
  }
  beginPath() {
    this.#path = new this.#s.Path()
  }
  moveTo(x: number, y: number) {
    this.#path.moveTo(x, y)
  }
  lineTo(x: number, y: number) {
    this.#path.lineTo(x, y)
  }
  closePath() {
    this.#path.close()
  }
  rect(x: number, y: number, w: number, h: number) {
    this.#path.addRect(this.#s.rect(x, y, w, h))
  }
  arc(x: number, y: number, r: number, from: number, to: number) {
    if (to - from >= 2 * Math.PI) this.#path.addCircle(x, y, r)
    else
      this.#path.arcTo(
        this.#s.rect(x - r, y - r, 2 * r, 2 * r),
        (from * 180) / Math.PI,
        ((to - from) * 180) / Math.PI,
      )
  }
  roundRect(x: number, y: number, w: number, h: number, radii: number | Radius[]) {
    const [tl, tr, br, bl] = typeof radii === "number" ? Array<Radius>(4).fill({ x: radii, y: radii }) : radii
    const path = this.#path
    const corner = (left: number, top: number, r: Radius, angle: number) => {
      if (r.x && r.y) path.arcTo(this.#s.rect(left, top, 2 * r.x, 2 * r.y), angle, 90)
    }
    path.moveTo(x + tl.x, y).lineTo(x + w - tr.x, y)
    corner(x + w - 2 * tr.x, y, tr, -90)
    path.lineTo(x + w, y + h - br.y)
    corner(x + w - 2 * br.x, y + h - 2 * br.y, br, 0)
    path.lineTo(x + bl.x, y + h)
    corner(x, y + h - 2 * bl.y, bl, 90)
    path.lineTo(x, y + tl.y)
    corner(x, y, tl, 180)
    path.close()
  }
  clip(rule?: string) {
    this.#path.fillType = rule === "evenodd" ? "evenOdd" : "winding"
    this.#drawing.clipPath(this.#path, "intersect", true)
  }
  createLinearGradient(x: number, y: number, x2: number, y2: number) {
    return new Gradient([x, y], [x2, y2])
  }
  createPattern(tile: Canvas, repeat: string) {
    const { width, height } = tile
    const { data } = tile.getContext("2d").getImageData(0, 0, width, height)
    return new Pattern(this.#s.Image.fromRGBA(width, height, data), repeat)
  }
  #paint() {
    const ink = this.#state.fill
    if (typeof ink === "string") return { color: ink, antiAlias: true }
    if (ink instanceof Gradient)
      return {
        shader: this.#s.Shader.linearGradient(ink.start, ink.end, ink.colors, { positions: ink.positions }),
        antiAlias: true,
      }
    const { a = 1, d = 1, e = 0, f = 0 } = ink.matrix
    const x = ink.repeat === "repeat" || ink.repeat === "repeat-x" ? "repeat" : "decal"
    const y = ink.repeat === "repeat" || ink.repeat === "repeat-y" ? "repeat" : "decal"
    return {
      shader: ink.image.makeShader(x, y, "linear").withLocalMatrix(new this.#s.Matrix(a, 0, 0, d, e, f)),
    }
  }
  #draw(draw: (canvas: Drawing) => void) {
    const blur = parseFloat(this.#state.filter.slice(5))
    if (!(blur > 0)) return draw(this.#drawing)
    const layer = new this.#s.Surface(this.canvas.width, this.canvas.height)
    layer.getCanvas().setMatrix(this.#drawing.getTotalMatrix())
    draw(layer.getCanvas())
    this.#drawing.save()
    this.#drawing.resetMatrix()
    this.#drawing.drawImage(layer.makeImageSnapshot().blur(blur), 0, 0)
    this.#drawing.restore()
  }
  fill(rule?: string) {
    this.#path.fillType = rule === "evenodd" ? "evenOdd" : "winding"
    this.#draw((canvas) => canvas.drawPath(this.#path, this.#paint()))
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.#drawing.drawRect(this.#s.rect(x, y, w, h), this.#paint())
  }
  stroke() {
    const { stroke, width, cap, dash } = this.#state
    this.#drawing.drawPath(this.#path, {
      color: stroke,
      style: "stroke",
      strokeWidth: width,
      strokeCap: cap,
      dash: dash.length ? { intervals: dash } : undefined,
      antiAlias: true,
    })
  }
  drawPicture(picture: unknown, x: number, y: number) {
    this.#drawing.save()
    this.#drawing.translate(x, y)
    this.#drawing.drawPicture(picture)
    this.#drawing.restore()
  }
  drawPixels(
    source: { width: number; height: number; data: Uint8ClampedArray },
    x: number,
    y: number,
    w: number,
    h: number,
  ) {
    const image = this.#s.Image.fromRGBA(source.width, source.height, source.data)
    this.#drawing.drawImageRect(
      image,
      this.#s.rect(0, 0, source.width, source.height),
      this.#s.rect(x, y, w, h),
      {},
      "linear",
    )
  }
  drawImage(image: NativeImage | Canvas, x: number, y: number, w: number, h: number) {
    let decoded = images.get(image)
    if (!decoded) {
      const { width, height } = image
      const ctx = createCanvas(width, height).getContext("2d")
      ctx.drawImage(image, 0, 0)
      decoded = this.#s.Image.fromRGBA(width, height, ctx.getImageData(0, 0, width, height).data)
      images.set(image, decoded)
    }
    this.#drawing.drawImageRect(
      decoded,
      this.#s.rect(0, 0, image.width, image.height),
      this.#s.rect(x, y, w, h),
      {},
      this.#state.smoothing ? "linear" : "nearest",
    )
  }
  shapedText(layout: Shaper, runs: ShapedRun[], x: number, y: number) {
    this.#draw((canvas) => canvas.drawShapedText(layout, runs, x, y, this.#paint()))
  }
  text(
    text: string,
    x: number,
    y: number,
    file: string | Uint8Array,
    size: number,
    letter: number,
    word: number,
  ) {
    let face = faces.get(file)
    if (!face) {
      face = this.#s.Typeface.fromData(
        typeof file === "string" ? readFileSync(new URL("../fonts/" + file, import.meta.url)) : file,
      )
      faces.set(file, face)
    }
    const font = new this.#s.Font(face, size)
    this.#draw((canvas) => {
      const paint = this.#paint()
      if (!letter && !word) return canvas.drawText(text, x, y, font, paint)
      let left = x
      for (const ch of text) {
        canvas.drawText(ch, left, y, font, paint)
        left += font.measureText(ch) + letter + (ch === " " ? word : 0)
      }
    })
  }
}
