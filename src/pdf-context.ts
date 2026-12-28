import { readFileSync } from "node:fs"
import { createCanvas, type Canvas, type Image } from "@napi-rs/canvas"
import type { Box, Viewport } from "./types.js"
import { peer } from "./peers.js"

type Path = (["M" | "L", number, number] | ["C", number, number, number, number, number, number] | ["Z"])[]
type Rule = "nonzero" | "evenodd"
type Radius = { x: number; y: number }
type Link = string | { page: number; x: number; y: number }
interface Ink {
  fill?: string | Gradient
  stroke?: string
  lineWidth?: number
  lineCap?: string
  dash?: number[]
  fillRule?: Rule
}
interface Sheet {
  save(): void
  restore(): void
  translate(x: number, y: number): void
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void
  drawPicture(picture: unknown, x: number, y: number): void
  scale(x: number, y: number): void
  opacity(alpha: number): void
  clipRect(x: number, y: number, w: number, h: number): void
  clipPath(path: Path, rule?: Rule): void
  drawPath(path: Path, paint: Ink): void
  drawRect(x: number, y: number, w: number, h: number, paint: Ink): void
  drawText(
    text: string,
    x: number,
    y: number,
    options: { font: string; size: number; color: string; characterSpacing: number; wordSpacing: number },
  ): void
  drawImage(bytes: Uint8Array, x: number, y: number, w: number, h: number): void
  link(x: number, y: number, w: number, h: number, target: Link): void
}
interface DocumentWriter {
  registerFont(name: string, bytes: Uint8Array): void
  addPage(size: Viewport): Sheet
  save(): Promise<Uint8Array>
}

export class PDFResources {
  readonly doc: DocumentWriter
  readonly #faces = new Map<string | Uint8Array, string>()
  readonly #images = new WeakMap<Image | Canvas, Uint8Array>()
  constructor(title: string, author?: string) {
    const { PDFDocument } = peer<{
      PDFDocument: new (info: { title: string; author?: string }) => DocumentWriter
    }>("pdf-typescript")
    this.doc = new PDFDocument({ title, author })
  }
  font(file: string | Uint8Array) {
    let name = this.#faces.get(file)
    if (!name) {
      name = "BrowserFont" + this.#faces.size
      const data =
        typeof file === "string" ? readFileSync(new URL("../fonts/" + file, import.meta.url)) : file
      this.doc.registerFont(name, data)
      this.#faces.set(file, name)
    }
    return name
  }
  image(image: Image | Canvas) {
    let bytes = this.#images.get(image)
    if (!bytes) {
      if ("toBuffer" in image) bytes = image.toBuffer("image/png")
      else {
        const canvas = createCanvas(image.width, image.height)
        canvas.getContext("2d").drawImage(image, 0, 0)
        bytes = canvas.toBuffer("image/png")
      }
      this.#images.set(image, bytes)
    }
    return bytes
  }
}

class Gradient {
  readonly stops: { offset: number; color: string }[] = []
  constructor(
    readonly x1: number,
    readonly y1: number,
    readonly x2: number,
    readonly y2: number,
  ) {}
  addColorStop(offset: number, color: string) {
    this.stops.push({ offset, color })
  }
}
type Repeat = "repeat" | "no-repeat" | "repeat-x" | "repeat-y"
class Pattern {
  matrix = { a: 1, d: 1, e: 0, f: 0 }
  constructor(
    readonly canvas: Canvas,
    readonly repeat: Repeat,
  ) {}
  setTransform(matrix: Partial<Pattern["matrix"]>) {
    Object.assign(this.matrix, matrix)
  }
}
function state() {
  return {
    fill: "black" as string | Gradient | Pattern,
    stroke: "black",
    width: 1,
    cap: "butt",
    dash: [] as number[],
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    x: 0,
    y: 0,
  }
}

// Adapt the browser's existing paint traversal to PDF operators. The paper scale
// lives outside this context, so layout, clipping and scrolling stay in CSS px.
export class PDFContext {
  readonly #stack: ReturnType<typeof state>[] = []
  #state = state()
  #path: Path = []
  #frame?: { bounds: [number, number, number, number]; rounded: boolean }
  constructor(
    readonly canvas: Viewport,
    readonly page: Sheet,
    readonly resources: PDFResources,
    readonly destination: (href: string) => Link | undefined,
  ) {}
  save() {
    this.#stack.push({ ...this.#state })
    this.page.save()
  }
  restore() {
    this.#state = this.#stack.pop()!
    this.page.restore()
  }
  beginLayer(alpha: number) {
    this.page.save()
    this.page.opacity(alpha)
  }
  endLayer() {
    this.page.restore()
  }
  getTransform() {
    const { a, b, c, d, x: e, y: f } = this.#state
    return { a, b, c, d, e, f }
  }
  translate(x: number, y: number) {
    this.transform(1, 0, 0, 1, x, y)
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    const old = this.#state
    this.#state = {
      ...old,
      a: old.a * a + old.c * b,
      b: old.b * a + old.d * b,
      c: old.a * c + old.c * d,
      d: old.b * c + old.d * d,
      x: old.a * e + old.c * f + old.x,
      y: old.b * e + old.d * f + old.y,
    }
    this.page.transform(a, b, c, d, e, f)
  }
  set fillStyle(value: string | Gradient | Pattern) {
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
  // Vector shadow silhouettes and PDF viewer interpolation use their natural defaults.
  set filter(_value: string) {}
  set imageSmoothingEnabled(_value: boolean) {}
  setLineDash(dash: number[]) {
    this.#state.dash = dash
  }
  createLinearGradient(x1: number, y1: number, x2: number, y2: number) {
    return new Gradient(x1, y1, x2, y2)
  }
  createPattern(canvas: Canvas, repeat: Repeat) {
    return new Pattern(canvas, repeat)
  }
  beginPath() {
    this.#path = []
    this.#frame = undefined
  }
  moveTo(x: number, y: number) {
    this.#frame = undefined
    this.#path.push(["M", x, y])
  }
  lineTo(x: number, y: number) {
    this.#frame = undefined
    this.#path.push(["L", x, y])
  }
  closePath() {
    this.#path.push(["Z"])
  }
  rect(x: number, y: number, w: number, h: number) {
    const first = !this.#path.length
    this.moveTo(x, y)
    this.lineTo(x + w, y)
    this.lineTo(x + w, y + h)
    this.lineTo(x, y + h)
    this.closePath()
    if (first) this.#frame = { bounds: [x, y, w, h], rounded: false }
  }
  roundRect(x: number, y: number, w: number, h: number, radii: number | Radius[]) {
    const [a, b, c, d] = typeof radii === "number" ? Array<Radius>(4).fill({ x: radii, y: radii }) : radii
    const k = (4 * (Math.SQRT2 - 1)) / 3,
      right = x + w,
      bottom = y + h
    const first = !this.#path.length
    this.moveTo(x + a.x, y)
    this.lineTo(right - b.x, y)
    this.#path.push(["C", right - b.x * (1 - k), y, right, y + b.y * (1 - k), right, y + b.y])
    this.lineTo(right, bottom - c.y)
    this.#path.push(["C", right, bottom - c.y * (1 - k), right - c.x * (1 - k), bottom, right - c.x, bottom])
    this.lineTo(x + d.x, bottom)
    this.#path.push(["C", x + d.x * (1 - k), bottom, x, bottom - d.y * (1 - k), x, bottom - d.y])
    this.lineTo(x, y + a.y)
    this.#path.push(["C", x, y + a.y * (1 - k), x + a.x * (1 - k), y, x + a.x, y])
    this.closePath()
    if (first) this.#frame = { bounds: [x, y, w, h], rounded: true }
  }
  arc(x: number, y: number, r: number, from: number, to: number) {
    if (to - from < 2 * Math.PI) throw new RangeError("Expected a full control circle")
    this.roundRect(x - r, y - r, 2 * r, 2 * r, r)
  }
  clip(rule?: Rule) {
    // Link annotations have rectangular bounds and live outside the page content stream.
    if (this.#frame) {
      this.page.clipRect(...this.#frame.bounds)
      if (!this.#frame.rounded) return
    }
    if (this.#path.length) this.page.clipPath(this.#path, rule)
    else this.page.clipRect(0, 0, 0, 0)
  }
  fill(rule?: Rule) {
    const { fill } = this.#state
    if (this.#path.length && !(fill instanceof Pattern))
      this.page.drawPath(this.#path, { fill, fillRule: rule })
  }
  stroke() {
    const { cap, width, stroke, dash } = this.#state
    if (this.#path.length)
      this.page.drawPath(this.#path, {
        stroke,
        lineWidth: width,
        lineCap: cap,
        dash: dash.length ? dash : undefined,
      })
  }
  fillRect(x: number, y: number, w: number, h: number) {
    if (w <= 0 || h <= 0) return
    const { fill } = this.#state
    if (!(fill instanceof Pattern)) return this.page.drawRect(x, y, w, h, { fill })
    // A repeating root gradient paints a single bounded image under the vector content.
    const width = Math.ceil(w),
      height = Math.ceil(h)
    if (width * height > 32 * 1024 * 1024) throw new RangeError("PDF background exceeds 32 Mi pixels")
    const background = createCanvas(width, height)
    const brush = background.getContext("2d")
    const pattern = brush.createPattern(fill.canvas, fill.repeat)
    if (!pattern) return
    pattern.setTransform(fill.matrix)
    brush.fillStyle = pattern
    brush.fillRect(0, 0, width, height)
    this.drawImage(background, x, y, w, h)
  }
  drawPicture(picture: unknown, x: number, y: number) {
    this.page.drawPicture(picture, x, y)
  }
  drawImage(image: Image | Canvas, x: number, y: number, w: number, h: number) {
    if (w > 0 && h > 0) this.page.drawImage(this.resources.image(image), x, y, w, h)
  }
  text(
    text: string,
    x: number,
    y: number,
    file: string | Uint8Array,
    size: number,
    characterSpacing: number,
    wordSpacing: number,
  ) {
    const color = this.#state.fill
    const baseline = x * this.#state.b + y * this.#state.d + this.#state.y
    if (
      typeof color === "string" &&
      text &&
      (this.#state.b !== 0 || (baseline >= 0 && baseline < this.canvas.height))
    )
      this.page.drawText(text, x, y, {
        font: this.resources.font(file),
        size,
        color,
        characterSpacing,
        wordSpacing,
      })
  }
  link(box: Box) {
    const a = box.element as HTMLAnchorElement
    if (a.localName !== "a" || !a.hasAttribute("href") || box.style.visibility !== "visible") return
    const target = this.destination(a.href)
    if (target && box.width > 0 && box.height > 0) this.page.link(box.x, box.y, box.width, box.height, target)
  }
  // Filtered content travels through the raster path. Keep its link annotations
  // in the page coordinate system, including nested transforms and overflow.
  filteredLinks(box: Box) {
    const clips = (axis: string) => /^(auto|hidden|scroll|clip)$/.test(box.style["overflow-" + axis])
    this.save()
    if (clips("x") && clips("y")) this.page.clipRect(box.x, box.y, box.width, box.height)
    for (const child of box.children) {
      if (child.kind !== "box" || child.style.display === "none" || child.inverse === null) continue
      this.save()
      if (child.transform) {
        const { a, b, c, d, e, f } = child.transform
        this.transform(a, b, c, d, e, f)
      }
      this.link(child)
      if (child.children.length) this.filteredLinks(child)
      this.restore()
    }
    this.restore()
  }
}
