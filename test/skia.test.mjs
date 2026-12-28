import { deepEqual, equal, ok, throws } from "node:assert/strict"
import { createRequire } from "node:module"
import { test } from "node:test"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "browser-typescript"

const require = createRequire(import.meta.url)
let available = true
try {
  require.resolve("skia-typescript")
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error
  available = false
}
const peer = { skip: available ? false : "Optional skia-typescript peer is absent" }
const skia = { renderer: "skia-typescript" }
const red = [255, 0, 0, 255],
  blue = [0, 0, 255, 255],
  white = [255, 255, 255, 255]

async function page(t, html, css) {
  const p = new Page({ viewport: { width: 96, height: 64 } })
  t.after(() => p.close())
  await p.setContent("<!doctype html><style>body{margin:0}" + css + "</style>" + html)
  return p
}

async function decode(bytes) {
  const image = await loadImage(bytes)
  const { width, height } = image
  const ctx = createCanvas(width, height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  const { data } = ctx.getImageData(0, 0, width, height)
  return {
    width,
    height,
    pixel(x, y) {
      const index = 4 * (y * width + x)
      return Array.from(data.subarray(index, index + 4))
    },
  }
}

function near(actual, expected, tolerance = 1) {
  equal(actual.length, expected.length)
  actual.forEach((v, i) =>
    ok(Math.abs(v - expected[i]) <= tolerance, "Expected " + actual + " near " + expected),
  )
}

test("native stays the default and the optional renderer is chosen explicitly", async (t) => {
  const p = await page(t, "<div>Ink</div>", "div{font:16px Arial;color:#234}")
  const png = p.screenshot()
  deepEqual(png, p.screenshot({ renderer: "native" }))
  throws(() => p.screenshot({ renderer: "unknown" }), /renderer/)
  throws(() => p.screenshot({ ...skia, scale: 0 }), RangeError)
  if (!available) {
    throws(() => p.screenshot(skia), /optional skia-typescript peer/)
    return
  }
  const { Surface } = require("skia-typescript")
  const encode = t.mock.method(Surface.prototype, "encodeToBytes")
  p.screenshot(skia)
  equal(encode.mock.callCount(), 1)
  deepEqual(p.screenshot(), png)
  equal(encode.mock.callCount(), 1)
})

test("Skia draws solid colors, transparent backgrounds, gradient stops and hard edges", peer, async (t) => {
  const p = await page(
    t,
    "<header></header><main></main>",
    "header{height:8px;background:#1257a4}main{height:20px;background:linear-gradient(to right,red 0 25%,blue 25% 50%,black)}",
  )
  const { pixel } = await decode(p.screenshot({ ...skia, background: "transparent" }))
  deepEqual(pixel(50, 4), [18, 87, 164, 255])
  deepEqual(pixel(23, 14), red)
  deepEqual(pixel(24, 14), blue)
  near(pixel(72, 14), [0, 0, 125, 255], 4)
  deepEqual(pixel(48, 58), [0, 0, 0, 0])
})

test("Skia clips oversized children inside a rounded border and composites a group once", peer, async (t) => {
  const p = await page(
    t,
    "<main><div><aside></aside></div></main>",
    "main{width:44px;height:44px;overflow:hidden;border-radius:50%;border:4px solid #123456}div{width:80px;height:80px;background:red;opacity:.5}aside{margin-left:20px;width:42px;height:44px;background:blue}",
  )
  const { pixel } = await decode(p.screenshot(skia))
  deepEqual(pixel(1, 1), white)
  deepEqual(pixel(2, 26), [18, 52, 86, 255])
  near(pixel(10, 26), [255, 127, 127, 255])
  near(pixel(32, 26), [127, 127, 255, 255])
  deepEqual(pixel(58, 26), white)
})

test("Skia rerenders control state and bundled glyphs with spacing and decorations", peer, async (t) => {
  const p = await page(
    t,
    '<input type="checkbox" checked><input type="radio" checked><div>Ab cd</div>',
    "input{position:absolute;top:0;left:0;width:20px;height:20px;accent-color:blue;margin:0}input+input{left:24px}div{position:absolute;left:3px;top:24px;font:italic bold 18px/24px Arial;letter-spacing:1px;word-spacing:2px;color:red;text-decoration:underline}",
  )
  const { pixel } = await decode(p.screenshot(skia))
  deepEqual(pixel(4, 4), blue)
  deepEqual(pixel(34, 10), blue)
  let ink = 0
  for (let y = 25; y < 43; y++)
    for (let x = 0; x < 70; x++) {
      const [r, g, b] = pixel(x, y)
      if (r > 200 && g < 100 && b < 100) ink++
    }
  ok(ink > 65, "Expected red glyph ink above the underline, saw " + ink + " pixels")
  p.query("input").checked = false
  const next = await decode(p.screenshot(skia))
  deepEqual(next.pixel(4, 4), white)
  deepEqual(next.pixel(34, 10), blue)
})

test(
  "Skia draws decoded images with object-fit and reuses the loaded asset across frames",
  peer,
  async (t) => {
    const source = createCanvas(20, 10)
    const brush = source.getContext("2d")
    brush.fillStyle = "red"
    brush.fillRect(0, 0, 10, 10)
    brush.fillStyle = "blue"
    brush.fillRect(10, 0, 10, 10)
    const p = await page(
      t,
      '<img src="' + source.toDataURL() + '">',
      "img{display:block;width:48px;height:48px;object-fit:contain;object-position:bottom}",
    )
    deepEqual(p.errors, [])
    equal(p.query("img").naturalWidth, 20)
    const { pixel } = await decode(p.screenshot(skia))
    deepEqual(pixel(8, 12), white)
    deepEqual(pixel(9, 36), red)
    deepEqual(pixel(39, 36), blue)
    p.query("img").style.objectPosition = "top"
    const moved = await decode(p.screenshot(skia))
    deepEqual(moved.pixel(8, 12), red)
    deepEqual(moved.pixel(39, 36), white)
  },
)

test("Skia scales viewport and full-page captures while fixed items stay anchored", peer, async (t) => {
  const p = await page(
    t,
    "<main></main><aside></aside>",
    "body{height:136px}main{position:absolute;left:20px;top:72px;width:20px;height:12px;background:red}aside{position:fixed;left:3px;top:2px;width:10px;height:10px;background:blue}",
  )
  p.scrollTo(0, 64)
  const viewport = await decode(p.screenshot({ ...skia, scale: 2 }))
  equal(viewport.width, 192)
  equal(viewport.height, 128)
  deepEqual(viewport.pixel(42, 22), red)
  deepEqual(viewport.pixel(9, 7), blue)
  const full = await decode(p.screenshot({ ...skia, scale: 2, fullPage: true }))
  equal(full.width, 192)
  equal(full.height, 272)
  deepEqual(full.pixel(42, 22), white)
  deepEqual(full.pixel(42, 150), red)
  deepEqual(full.pixel(9, 7), blue)
  deepEqual(p.scrollPosition, { x: 0, y: 64 })
})
