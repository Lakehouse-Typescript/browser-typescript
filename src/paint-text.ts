import { textFor, hasTextProfile, bundledFamily } from "./text-layout.js"
import { PDFContext } from "./pdf-context.js"
import { SkiaContext } from "./skia.js"
import { fileURLToPath } from "node:url"
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas"
import { list } from "postcss"
import type { Style } from "./style.js"
import type { TextRun, Viewport } from "./types.js"
import { color, shadows } from "./paint-style.js"

const registered = new Set<string>()
interface Metrics {
  file: string | Uint8Array
  style: Style
  apply(ctx: SKRSContext2D): void
  ruler?: SKRSContext2D
  words: Map<string, number>
  previous?: Map<string, number>
  wordCost: number
  labelMisses: number
  advances?: Map<string, number>
  height?: number
}
const metrics: Metrics[] = []
let lastFamily = ""
let lastAlias = ""

// Trusted fixture runners may supply fonts from their own local checkout.
// Keep registration separate from the page's network and script capabilities.
const localFonts = new Map<string, { alias: string; data: Uint8Array }>()
export function registerFont(name: string, data: Uint8Array) {
  const key = name.trim().toLowerCase()
  if (!key || localFonts.has(key)) throw new Error("Expected a new font family")
  const alias = "BrowserTypeLocal" + localFonts.size
  const bytes = Buffer.from(data)
  if (!GlobalFonts.register(bytes, alias)) throw new Error("Unable to register " + name)
  localFonts.set(key, { alias, data: bytes })
  metrics.length = 0
  lastFamily = ""
}

function fontFamily(names: string) {
  for (const part of list.comma(names)) {
    const name = part.toLowerCase().replace(/["']/g, "")
    if (localFonts.has(name)) return name
    const bundled = bundledFamily(name)
    if (bundled) return bundled
  }
  return "Serif"
}

function selectFont(style: Style): Metrics {
  // Most runs alternate between a paragraph and one inline style. Resolve these
  // directly, before building CSS strings or touching a native drawing context.
  for (let i = 0; i < metrics.length; i++) {
    const entry = metrics[i]
    const active = entry.style
    if (
      active["font-weight"] === style["font-weight"] &&
      active["font-size"] === style["font-size"] &&
      active["font-family"] === style["font-family"] &&
      active["font-style"] === style["font-style"] &&
      active["letter-spacing"] === style["letter-spacing"] &&
      active["word-spacing"] === style["word-spacing"] &&
      active["font-kerning"] === style["font-kerning"] &&
      active.direction === style.direction
    ) {
      if (i > 1) {
        metrics.splice(i, 1)
        metrics.unshift(entry)
      }
      return entry
    }
  }
  const names = style["font-family"] || "serif"
  if (lastFamily !== names) {
    lastFamily = names
    lastAlias = fontFamily(names)
  }
  const family = lastAlias
  const local = localFonts.get(family)
  const alias = local?.alias ?? "BrowserType" + family
  const bold = style["font-weight"] === "bold" || Number(style["font-weight"]) >= 600
  const italic = /^(italic|oblique)/.test(style["font-style"])
  const variant = (bold ? "Bold" : "") + (italic ? "Italic" : "") || "Regular"
  const file = `Liberation${family}-${variant}.ttf`
  if (!local && !registered.has(file)) {
    const path = fileURLToPath(new URL("../fonts/" + file, import.meta.url))
    if (
      !GlobalFonts.registerFromPath(path, alias, {
        weight: bold ? 700 : 400,
        style: italic ? "italic" : "normal",
      })
    ) {
      throw new Error("Unable to register " + file)
    }
    registered.add(file)
  }

  const direction = style.direction === "rtl" ? "rtl" : "ltr"
  const name = `${italic ? "italic " : ""}${bold ? "bold " : ""}${style["font-size"] || "16px"} ${alias}`
  const letter = (parseFloat(style["letter-spacing"]) || 0) + "px"
  const word = (parseFloat(style["word-spacing"]) || 0) + "px"
  const kerning = style["font-kerning"] === "none" ? "none" : "auto"
  const entry: Metrics = {
    file: local?.data ?? file,
    style: {
      "font-family": style["font-family"],
      "font-size": style["font-size"],
      "font-weight": style["font-weight"],
      "font-style": style["font-style"],
      "letter-spacing": style["letter-spacing"],
      "word-spacing": style["word-spacing"],
      "font-kerning": style["font-kerning"],
      direction: style.direction,
    },
    words: new Map(),
    wordCost: 0,
    labelMisses: 0,
    apply(ctx) {
      ctx.lang = "en"
      ctx.direction = direction
      ctx.font = name
      ctx.letterSpacing = letter
      ctx.wordSpacing = word
      ctx.fontKerning = kerning
    },
  }
  if (metrics.length === 32) metrics.pop()
  metrics.unshift(entry)
  return entry
}

// Each retained font gets at most one small ruler. A cache hit needs neither
// a context switch nor another call to the native text shaper.
function ruler(entry: Metrics) {
  if (!entry.ruler) {
    entry.ruler = createCanvas(1, 1).getContext("2d")
    entry.apply(entry.ruler)
  }
  return entry.ruler
}

// A run's layout rectangle follows advances, not glyph ink. Measure the
// actual overhang for fallback fonts, combining marks and horizontal clipping.
export function textOverhang(run: TextRun) {
  if (hasTextProfile(run.style)) return 2 * parseFloat(run.style["font-size"])
  const m = ruler(selectFont(run.style)).measureText(run.text)
  const baseline = (run.height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2
  return Math.max(
    0,
    Math.abs(m.actualBoundingBoxLeft),
    m.actualBoundingBoxRight - run.width,
    m.actualBoundingBoxAscent - baseline,
    baseline + m.actualBoundingBoxDescent - run.height,
  )
}

export function fontHeight(style: Style): number {
  if (parseFloat(style["font-size"]) === 0) return 0
  const bucket = selectFont(style)
  const shaped = textFor(style, bucket.file)
  if (shaped) {
    const { ascent, descent } = shaped.metrics()
    return ascent + descent
  }
  if (bucket.height !== undefined) return bucket.height
  const m = ruler(bucket).measureText("M")
  bucket.height = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent
  return bucket.height
}

// Tables can contain thousands of distinct numbers and codes but only a small
// alphabet of glyph pairs. The bundled faces kern pairs such as "11" and "AV".
// Using native advances for pairs keeps that kerning. Only integral sizes
// and short runs stay within the exact binary precision of the native ruler.
function uncachedWidth(entry: Metrics, text: string) {
  const ctx = ruler(entry)
  if (
    typeof entry.file === "string" &&
    text.length >= 3 &&
    text.length <= 32 &&
    /^[-+A-Z0-9.,:%/]+$/.test(text) &&
    ++entry.labelMisses > 48
  ) {
    const s = entry.style
    const size = parseFloat(s["font-size"])
    if (
      Number.isInteger(size) &&
      size > 0 &&
      size <= 128 &&
      s.direction === "ltr" &&
      !parseFloat(s["word-spacing"]) &&
      !parseFloat(s["letter-spacing"])
    ) {
      const table = (entry.advances ??= new Map<string, number>())
      function advance(value: string) {
        let width = table.get(value)
        if (width === undefined) {
          width = ctx.measureText(value).width
          table.set(value, width)
        }
        return width
      }
      let total = advance(text[0])
      for (let i = 1; i < text.length; i++) total += advance(text.slice(i - 1, i + 1)) - advance(text[i - 1])
      return total
    }
  }
  return ctx.measureText(text).width
}

export function measure(text: string, style: Style): number {
  if (!text || parseFloat(style["font-size"]) === 0) return 0
  const bucket = selectFont(style)
  const shaped = textFor(style, bucket.file)
  if (shaped) return shaped.measure(text)
  const { words } = bucket
  const cached = words.get(text)
  if (cached !== undefined) return cached
  const width = bucket.previous?.get(text) ?? uncachedWidth(bucket, text)
  // Rotate two bounded generations instead of evicting one key on every
  // miss. A resize can reuse short labels even after a long stream of rows.
  if (text.length <= 64) {
    if (bucket.wordCost + text.length + 12 > 32768) {
      bucket.previous = words
      bucket.words = new Map()
      bucket.wordCost = 0
    }
    bucket.wordCost += text.length + 12
    bucket.words.set(text, width)
  }
  return width
}

export function visualRange(text: string, style: Style) {
  if (!hasTextProfile(style) || !parseFloat(style["font-size"])) return
  return textFor(style, selectFont(style).file)?.visualRange(text)
}

export function lineBreaks(text: string, style: Style) {
  if (!hasTextProfile(style)) return
  return textFor(style, selectFont(style).file)?.layout.breakPoints(text)
}

export function drawText(
  ctx: SKRSContext2D | SkiaContext | PDFContext,
  run: TextRun,
  viewport: Viewport,
  scale: number,
) {
  const { text, x, y, style, height, width } = run
  const size = parseFloat(style["font-size"] || "16px")
  if (!size || !text || style.visibility === "hidden" || style.visibility === "collapse") return
  ctx.save()
  const metrics = selectFont(style)
  const shaped = textFor(style, metrics.file)
  if (!shaped && !(ctx instanceof SkiaContext || ctx instanceof PDFContext)) {
    metrics.apply(ctx)
    ctx.textAlign = "left"
  }
  const runs = shaped?.runs(text)
  const faceMetrics = shaped?.metrics()
  const m = faceMetrics
    ? { fontBoundingBoxAscent: faceMetrics.ascent, fontBoundingBoxDescent: faceMetrics.descent }
    : (ctx instanceof SkiaContext || ctx instanceof PDFContext ? ruler(metrics) : ctx).measureText(text)
  const fill = (left: number, top: number) => {
    if (shaped && runs) {
      if (ctx instanceof PDFContext) {
        for (const part of runs)
          ctx.text(
            text.slice(part.start, part.end),
            left + part.x,
            top,
            shaped.face.file(part.fontId),
            size,
            shaped.options.letterSpacing,
            shaped.options.wordSpacing,
          )
      } else if (ctx instanceof SkiaContext) ctx.shapedText(shaped.layout, runs, left, top)
      else {
        ctx.beginPath()
        shaped.layout.tracePath(runs, ctx, left, top)
        ctx.fill()
      }
      return
    }
    if (ctx instanceof SkiaContext || ctx instanceof PDFContext)
      ctx.text(
        text,
        left,
        top,
        metrics.file,
        size,
        parseFloat(style["letter-spacing"]) || 0,
        parseFloat(style["word-spacing"]) || 0,
      )
    else ctx.fillText(text, left, top)
  }
  const baseline = y + (height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2

  for (const shadow of shadows(style["text-shadow"], style, viewport)) {
    ctx.save()
    ctx.fillStyle = shadow.color
    if (shadow.blur) ctx.filter = `blur(${(shadow.blur * scale) / 2}px)`
    fill(x + shadow.x, baseline + shadow.y)
    ctx.restore()
  }
  ctx.fillStyle = style.color || "black"
  fill(x, baseline)
  const line = style["text-decoration-line"] || ""
  if (line && line !== "none") {
    const thickness = Math.max(1, Math.round(size / 16))
    ctx.fillStyle = color(style["text-decoration-color"], style)
    if (line.includes("underline")) ctx.fillRect(x, baseline + thickness, width, thickness)
    if (line.includes("overline")) ctx.fillRect(x, baseline - m.fontBoundingBoxAscent, width, thickness)
    if (line.includes("line-through")) ctx.fillRect(x, baseline - size * 0.3, width, thickness)
  }
  ctx.restore()
}
