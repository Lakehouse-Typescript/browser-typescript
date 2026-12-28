import { deepEqual, equal, ok, throws } from "node:assert/strict"
import { test } from "node:test"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { measure, paint, paintOrder } from "../dist/paint.js"
import { fontHeight } from "../dist/paint-text.js"

const viewport = { width: 80, height: 60 }
const red = [255, 0, 0, 255]
const blue = [0, 0, 255, 255]
const white = [255, 255, 255, 255]
const black = [0, 0, 0, 255]

function box(x, y, width, height, style = {}, children = [], localName = "div") {
  const rect = { x, y, width, height }
  return { kind: "box", element: { localName }, style, ...rect, content: { ...rect }, children }
}

async function pixels(root, options) {
  const image = await loadImage(paint(root, viewport, options))
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
}

test("PNG dimensions, transparency and allocation limits", async () => {
  const root = box(0, 0, 20, 12, { "background-color": "red" })
  const scaled = await loadImage(paint(root, viewport, { scale: 1.5 }))
  equal(scaled.width, 120)
  equal(scaled.height, 90)
  const p = await pixels(root, { scale: 1.5, background: "transparent" })
  deepEqual(p(29, 17), red)
  deepEqual(p(30, 18), [0, 0, 0, 0])
  for (const scale of [0, -1, Infinity, NaN]) throws(() => paint(root, viewport, { scale }), RangeError)
  throws(() => paint(root, { width: 32769, height: 1 }), RangeError)
  throws(() => paint(root, { width: 8000, height: 8000 }), RangeError)
  throws(() => paint(root, viewport, { scrollY: Infinity }), RangeError)
})

test("body paints the full canvas once when the html background is transparent", async () => {
  const body = box(8, 8, 50, 12, { "background-color": "rgb(255 0 0 / 50%)" }, [], "body")
  const root = box(0, 0, 80, 28, { "background-color": "rgba(0, 0, 0, 0)" }, [body], "html")
  const p = await pixels(root)
  deepEqual(p(0, 0), p(15, 15))
  deepEqual(p(79, 59), p(15, 15))
  ok(Math.abs(p(15, 15)[1] - 127) <= 1)
  root.style["background-color"] = "blue"
  const q = await pixels(root)
  deepEqual(q(79, 59), blue)
  equal(q(15, 15)[1], 0)
})

test("positioned siblings paint by z-index and retain tree order within each layer", async () => {
  const colored = (ink, z) =>
    box(2, 2, 18, 18, { "background-color": ink, position: "absolute", "z-index": z })
  const a = colored("red", "2"),
    b = colored("blue", "2"),
    c = colored("white", "-1")
  const normal = box(2, 2, 18, 18, { "background-color": "black", "z-index": "4" })
  const root = box(0, 0, 80, 60, {}, [a, b, c, normal])
  deepEqual(paintOrder(root), [c, normal, a, b])
  equal(paintOrder(root), paintOrder(root))
  equal(paintOrder(a), a.children)
  deepEqual(root.children, [a, b, c, normal])
  deepEqual((await pixels(root))(10, 10), blue)
})

test("scroll moves document content while viewport-fixed descendants stay put", async () => {
  const fixed = box(4, 3, 13, 10, { position: "fixed", "background-color": "red" })
  const normal = box(26, 33, 18, 10, { "background-color": "blue" })
  const root = box(0, 0, 80, 130, {}, [normal, fixed])
  const p = await pixels(root, { scrollX: 5, scrollY: 30, scale: 2 })
  deepEqual(p(12, 8), red)
  deepEqual(p(50, 12), blue)
  deepEqual(p(50, 75), white)
})

test("opacity composites an overlapping subtree once and respects the parent clip", async () => {
  const child = box(12, 5, 30, 20, { "background-color": "blue" })
  const layer = box(5, 5, 22, 20, { "background-color": "red", opacity: "0.5" }, [child])
  const sibling = box(0, 30, 10, 8, { "background-color": "blue", opacity: "0.3" })
  const root = box(0, 0, 36, 60, { overflow: "hidden" }, [layer, sibling])
  const p = await pixels(root)
  deepEqual(p(15, 15), p(33, 15))
  ok(Math.abs(p(15, 15)[0] - 127) <= 1)
  equal(p(15, 15)[2], 255)
  equal(p(7, 15)[0], 255)
  deepEqual(p(37, 15), white)
  ok(p(5, 35)[0] > 170)
})

test("rounded borders clip overflowing children inside the padding edge", async () => {
  const style = { overflow: "hidden", "background-color": "red" }
  for (const side of ["top", "right", "bottom", "left"]) {
    style[`border-${side}-width`] = "3px"
    style[`border-${side}-style`] = "solid"
    style[`border-${side}-color`] = side === "left" ? "red" : "black"
  }
  for (const corner of ["top-left", "top-right", "bottom-right", "bottom-left"])
    style[`border-${corner}-radius`] = "50%"
  const root = box(10, 10, 40, 40, style, [box(0, 0, 60, 60, { "background-color": "blue" })])
  const p = await pixels(root)
  deepEqual(p(10, 10), white)
  deepEqual(p(11, 30), red)
  deepEqual(p(30, 11), black)
  deepEqual(p(30, 30), blue)
  deepEqual(p(50, 30), white)
})

test("gradient stops resolve nested colors, hard edges, percentages and lengths", async () => {
  const root = box(0, 0, 80, 50, {
    "background-image": "linear-gradient(to right, rgb(255,0,0) 0 25%, blue 20px 50%, black 100%)",
  })
  const p = await pixels(root)
  deepEqual(p(19, 15), red)
  deepEqual(p(20, 15), blue)
  deepEqual(p(37, 15), blue)
  ok(Math.abs(p(60, 15)[2] - 127) < 6)
  root.style["background-image"] = "linear-gradient(0deg, red, white, blue)"
  const q = await pixels(root)
  ok(q(40, 2)[2] > 240 && q(40, 2)[0] < 40)
  ok(q(40, 48)[0] > 240 && q(40, 48)[2] < 40)
})

test("box shadows stay outside transparent boxes and inset shadows stay inside", async () => {
  const root = box(10, 10, 30, 30, { "box-shadow": "6px 6px 0 2px red, inset 3px 0 blue" })
  const p = await pixels(root)
  deepEqual(p(11, 30), blue)
  deepEqual(p(30, 30), white)
  deepEqual(p(46, 30), red)
  deepEqual(p(49, 30), white)
})

test("object-fit and object-position clip an image to its content box", async () => {
  const source = createCanvas(20, 10)
  const ctx = source.getContext("2d")
  ctx.fillStyle = "red"
  ctx.fillRect(0, 0, 10, 10)
  ctx.fillStyle = "blue"
  ctx.fillRect(10, 0, 10, 10)
  const root = box(10, 10, 40, 40, { "object-fit": "contain", "object-position": "bottom" })
  root.image = await loadImage(source.toBuffer("image/png"))
  const p = await pixels(root)
  deepEqual(p(12, 12), white)
  deepEqual(p(18, 43), red)
  deepEqual(p(43, 43), blue)
  root.style = { "object-fit": "cover", "object-position": "right" }
  const q = await pixels(root)
  deepEqual(q(5, 15), white)
  deepEqual(q(17, 15), blue)
})

test("measurement and drawing share bundled fonts, spacing and text decoration", async () => {
  const style = { "font-size": "16px", "font-family": "Arial, sans-serif", color: "red" }
  const width = measure("Hello world", style)
  ok(Math.abs(width - 79.14) < 0.02)
  ok(measure("Hello world", { ...style, "font-weight": "700" }) > width)
  ok(
    Math.abs(
      measure("Hello world", { ...style, "letter-spacing": "1px", "word-spacing": "2px" }) - width - 13,
    ) < 0.1,
  )
  equal(
    measure("iiii", { ...style, "font-family": "monospace" }),
    measure("WWWW", { ...style, "font-family": "monospace" }),
  )
  equal(measure("hidden", { ...style, "font-size": "0px" }), 0)
  equal(measure("Hello world", style), width)
  const root = box(0, 0, 80, 60)
  const run = {
    kind: "text",
    element: root.element,
    text: "Hello",
    style: { ...style, "text-decoration-line": "underline", "text-decoration-color": "blue" },
    x: 4,
    y: 10,
    width: measure("Hello", style),
    height: 20,
  }
  root.children.push(run)
  const pixel = await pixels(root)
  const colors = Array.from({ length: 20 }, (_, y) =>
    Array.from({ length: 40 }, (_, x) => pixel(x + 4, y + 10)),
  ).flat()
  ok(colors.some(([r, g, b]) => r > 225 && g < 60 && b < 60))
  ok(colors.some(([r, g, b]) => r < 180 && g < 180 && b > 230))
})

test("form controls reflect checked state and accent color", async () => {
  const root = box(10, 10, 20, 20, { "accent-color": "red" })
  root.element = { localName: "input", type: "radio", checked: true }
  deepEqual((await pixels(root))(20, 20), red)
  root.element.checked = false
  deepEqual((await pixels(root))(20, 20), white)
  root.element.type = "checkbox"
  root.element.checked = true
  deepEqual((await pixels(root))(14, 14), red)
})

test("shared fractional box edges snap once per device pixel", async () => {
  const root = box(0, 0, 80, 60, {}, [
    box(0, 0, 19.6, 20, { "background-color": "red" }),
    box(19.6, 0, 20.4, 20, { "background-color": "blue" }),
  ])
  const at1 = await pixels(root)
  deepEqual(at1(19, 10), red)
  deepEqual(at1(20, 10), blue)
  const at2 = await pixels(root, { scale: 2 })
  deepEqual(at2(38, 10), red)
  deepEqual(at2(39, 10), blue)
})

test("long form labels stay inside the field", async () => {
  const style = { "font-size": "20px", "font-family": "Arial", color: "black" }
  const root = box(5, 10, 30, 25, style, [], "input")
  root.children.push({
    kind: "text",
    element: root.element,
    text: "MMMM",
    style,
    x: 5,
    y: 10,
    width: measure("MMMM", style),
    height: 25,
  })
  const pixel = await pixels(root)
  for (let y = 10; y < 35; y++) {
    for (let x = 35; x < 75; x++) deepEqual(pixel(x, y), white)
  }
})

test("propagated gradients use the root box and scroll with the document", async () => {
  const style = { "background-image": "linear-gradient(red, blue)" }
  const body = box(0, 0, 80, 20, style, [], "body")
  const root = box(0, 0, 80, 20, {}, [body], "html")
  const p = await pixels(root, { scale: 2 })
  ok(p(5, 2)[0] > 225)
  deepEqual(p(5, 2), p(5, 42))
  ok(p(5, 38)[2] > 225)
  root.height = body.height = 180
  const q = await pixels(root, { scrollY: 90 })
  ok(Math.abs(q(10, 0)[0] - 127) < 3)
  style["background-attachment"] = "fixed"
  const fixed = await pixels(root, { scrollY: 90 })
  ok(fixed(10, 0)[0] > 240)
})

test("viewport units in full page screenshots use the layout viewport", async () => {
  const root = box(0, 0, 60, 60, { "background-color": "red", "border-top-left-radius": "50vh" })
  const p = await pixels(root, { layoutViewport: { width: 80, height: 20 } })
  deepEqual(p(4, 4), red)
  deepEqual(p(0, 0), white)
})

test("an offscreen group keeps visible positioned descendants and applies its opacity once", async () => {
  const absolute = box(120, 315, 20, 16, { position: "absolute", "background-color": "blue" })
  const fixed = box(48, 12, 20, 12, { position: "fixed", "background-color": "red" })
  const group = box(0, 0, 60, 20, { opacity: "0.5" }, [box(0, 0, 15, 8, {}, [absolute, fixed])])
  const root = box(0, 0, 400, 600, {}, [group])
  const options = { scrollX: 110, scrollY: 300, scale: 1.5 }
  const pixel = await pixels(root, options)
  ok(Math.abs(pixel(25, 30)[0] - 127) <= 1)
  equal(pixel(25, 30)[2], 255)
  ok(Math.abs(pixel(80, 30)[2] - 127) <= 1)
  equal(pixel(80, 30)[0], 255)
  group.style["overflow-y"] = "hidden"
  const clipped = await pixels(root, options)
  deepEqual(clipped(25, 30), white)
  deepEqual(clipped(80, 30), white)
})

test("offscreen shadows and large glyphs can paint inside the viewport", async () => {
  const offset = box(-140, -250, 16, 16, { "box-shadow": "150px 260px 0 4px blue" })
  const text = {
    kind: "text",
    element: offset.element,
    style: { "font-size": "18px", "font-family": "Arial", color: "black", "text-shadow": "0 -200px red" },
    text: "Test",
    x: 36,
    y: 214,
    width: 34,
    height: 22,
  }
  const glyph = {
    ...text,
    style: { "font-size": "60px", "font-family": "Arial", color: "black" },
    text: "H",
    x: 12,
    y: 65,
    height: 0,
  }
  const root = box(0, 0, 80, 400, {}, [offset, text, glyph])
  const pixel = await pixels(root)
  deepEqual(pixel(8, 8), blue)
  ok(
    Array.from({ length: 24 }, (_, j) => pixel(40, j + 12)).some(
      ([r, g, b]) => r > 220 && g < 100 && b < 100,
    ),
  )
  ok(Array.from({ length: 50 }, (_, i) => pixel(i + 10, 56)).some(([r, g, b]) => r < 90 && g < 90 && b < 90))
})

test("invisible descendants skip rasterization, including inside a scrolled clip", () => {
  const clip = box(10, 210, 50, 20, { overflow: "hidden" })
  const offscreen = box(0, 800, 40, 20)
  const clipped = box(12, 240, 40, 20)
  let reads = 0
  for (const node of [offscreen, clipped])
    Object.defineProperty(node.style, "background-color", {
      get() {
        reads++
        return "red"
      },
    })
  clip.children.push(clipped)
  const root = box(0, 0, 80, 960, {}, [offscreen, clip])
  paint(root, viewport, { scrollY: 200 })
  equal(reads, 0)
  paint(root, viewport, { scrollY: 790 })
  ok(reads > 0)
})

test("text metrics remain independent across style changes and cache eviction", () => {
  const a = { "font-size": "16px", "font-family": "Arial" }
  const text = "AV Hello"
  const regular = measure(text, a)
  const spaced = measure(text, { ...a, "letter-spacing": "2px", "word-spacing": "3px" })
  ok(Math.abs(spaced - regular - 19) < 0.1)
  const bold = measure(text, { ...a, "font-weight": "700" })
  ok(bold > regular)
  const mono = measure(text, { ...a, "font-family": "monospace" })
  ok(mono !== regular)
  for (let n = 1; n <= 40; n++) measure(text, { ...a, "font-size": n + "px" })
  for (let n = 1; n <= 300; n++) measure("word" + n, a)
  equal(measure(text, { ...a, color: "red" }), regular)
  equal(measure(text, { ...a, "font-family": "monospace" }), mono)
  equal(measure(text, { ...a, "font-weight": "bold" }), bold)
  equal(measure(text, { ...a, "word-spacing": "3px", "letter-spacing": "2px" }), spaced)
})

test("alternating inline weights use the same metrics across cached and fresh words", () => {
  const body = { "font-family": "Arial", "font-size": "16px", "font-weight": "400" }
  const strong = { ...body, "font-weight": "700" }
  const normal = measure("Lake trail", body)
  const bold = measure("Lake trail", strong)
  ok(bold > normal)
  for (let i = 0; i < 50; i++) {
    equal(measure("Lake trail", { ...body, color: "navy" }), normal)
    equal(fontHeight({ ...strong }), 17)
    equal(measure("Lake trail", { ...strong }), bold)
    equal(fontHeight({ ...body }), 17)
    const next = "Lake trail " + i
    ok(measure(next, strong) > measure(next, body))
  }
})
