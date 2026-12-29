import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "browser-typescript"

const viewport = { width: 180, height: 120 }
const white = [255, 255, 255],
  cyan = [0, 255, 255],
  red = [255, 0, 0],
  blue = [0, 0, 255],
  yellow = [255, 255, 0]
async function open(t, html, options = {}) {
  const page = new Page({ viewport, filters: true, ...options })
  t.after(() => page.close())
  await page.setContent("<!doctype html><style>body{margin:0}</style>" + html)
  assert.deepEqual(page.errors, [])
  return page
}
async function pixels(bytes) {
  const image = await loadImage(bytes)
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
}
async function render(page) {
  const pdf = await page.pdf()
  const printed = execFileSync("pdftoppm", ["-singlefile", "-r", "96", "-png", "-"], { input: pdf })
  return Promise.all(
    [page.screenshot(), page.screenshot({ renderer: "skia-typescript" }), printed].map(pixels),
  )
}
function near(actual, expected, delta = 2) {
  for (const [i, x] of expected.entries())
    assert.ok(Math.abs(x - actual[i]) <= delta, actual + " expected " + expected)
}

test("filters operate in order on the flattened subtree, followed by group opacity", async (t) => {
  const page = await open(
    t,
    `<style>
  main{position:relative;width:80px;height:60px;background:red;filter:invert(1) opacity(.5);opacity:.5}
  div{position:absolute;left:20px;top:10px;width:30px;height:30px;background:blue}
  aside{position:absolute;top:10px;left:110px;width:40px;height:40px;background:red;filter:brightness(0) invert(1)}
  </style><main><div></div></main><aside></aside>`,
  )
  for (const at of await render(page)) {
    near(at(12, 12), [191, 255, 255])
    near(at(35, 20), [255, 255, 191])
    near(at(130, 30), white)
  }
  assert.equal(page.hitTest(35, 20).localName, "div")
  page.query("main").style.filter = "grayscale(1)"
  near((await pixels(page.screenshot()))(12, 12), [154, 154, 154])
})

test("a rotated shadow follows local axes and is clipped by the ancestor", async (t) => {
  const page = await open(
    t,
    `<style>
  main{position:absolute;left:20px;top:20px;width:100px;height:70px;overflow:hidden}
  div{position:absolute;left:50px;top:10px;width:24px;height:20px;background:red;
    transform-origin:0 0;transform:rotate(90deg);filter:drop-shadow(48px 0 blue)}
  </style><main><div></div></main>`,
    { compositor: true },
  )
  for (const at of await render(page)) {
    near(at(60, 42), red)
    near(at(60, 84), blue)
    near(at(60, 97), white)
  }
  assert.equal(page.hitTest(60, 84).localName, "main")
})

test("blur includes offscreen input and is scaled in CSS pixels", async (t) => {
  const page = await open(
    t,
    `<style>
  main{position:absolute;left:-100px;top:8px;width:140px;height:52px;background:red;filter:blur(4px)}
  aside{position:absolute;left:-40px;top:80px;width:30px;height:20px;background:blue;
    color:red;font-size:20px;filter:drop-shadow(3em 0 currentcolor)}
  </style><main></main><aside></aside>`,
  )
  for (const at of await render(page)) {
    near(at(0, 30), red, 5)
    assert.ok(at(39, 30)[1] > 80 && at(39, 30)[1] < 145)
    assert.ok(at(42, 30)[1] > 150 && at(42, 30)[1] < 230)
    near(at(60, 30), white)
    near(at(30, 90), red)
  }
  for (const renderer of ["native", "skia-typescript"]) {
    const at = await pixels(page.screenshot({ scale: 2, renderer }))
    near(at(60, 180), red)
    assert.ok(at(84, 60)[1] > 150 && at(84, 60)[1] < 230)
  }
})

test("fractional shadow chains keep their full reach at the layer and viewport edges", async (t) => {
  const chain = "drop-shadow(1px 0 blue) ".repeat(6)
  const page = await open(
    t,
    `<style>div{position:absolute;top:10px;left:10px;width:10px;height:20px;background:red;filter:${chain}}</style>
     <div></div>`,
  )
  // Each 1.5-pixel shift can touch two columns. The last two columns
  // carry 28 and 4 alpha units respectively over a white background.
  for (const renderer of ["native", "skia-typescript"]) {
    const capture = () => pixels(page.screenshot({ scale: 1.5, renderer }))
    page.query("div").style.left = "10px"
    const full = await capture()
    near(full(41, 30), [251, 251, 255], 1)
    page.query("div").style.left = -50 / 3 + "px"
    const clipped = await capture()
    near(clipped(0, 30), [227, 227, 255], 1)
    near(clipped(1, 30), full(41, 30), 1)
    near(clipped(2, 30), white)
  }
})

test("a nested transformed shadow reaches the printed sheet from outside the page", async (t) => {
  const chain = "drop-shadow(1px 0 blue) ".repeat(6)
  const page = await open(
    t,
    `<style>
      main,div{width:10px;height:10px}
      main{position:absolute;left:-25px;top:10px;filter:brightness(1)}
      div{transform-origin:0 0;transform:scale(1.5);background:red;filter:${chain}}
    </style><main><div></div></main>`,
    { compositor: true },
  )
  for (const at of await render(page)) {
    const [r, g, b] = at(0, 15)
    assert.ok(r < 220 && Math.abs(r - g) < 2 && b >= 250, "blue shadow at left edge")
    near(at(5, 15), white)
  }
})

test("nested translucent and filtered layers have independent origins", async (t) => {
  const page = await open(
    t,
    `<style>
  main{position:absolute;left:55px;top:24px;width:70px;height:50px;filter:invert();background:blue}
  main div {position:absolute;left:15px;top:8px;width:30px;height:30px;opacity:.5;background:red}
  main span {display:block;position:absolute;top:6px;left:5px;width:14px;height:14px;filter:invert();background:blue}
  </style><main><div><span></span></div></main>`,
  )
  for (const at of await render(page)) {
    near(at(60, 45), yellow)
    near(at(96, 50), [127, 255, 127])
    near(at(80, 45), [127, 127, 127])
    near(at(130, 28), white)
  }
})

test("root filters include the propagated background, while body filters leave the canvas behind them", async (t) => {
  const page = await open(
    t,
    "<style>html{filter:invert()}body{background:red}div{width:20px;height:20px;background:blue}</style><div></div>",
  )
  for (const at of await render(page)) {
    near(at(10, 10), yellow)
    near(at(150, 95), cyan)
  }
  page.document.documentElement.style.filter = "none"
  page.document.body.style.filter = "invert()"
  for (const at of await render(page)) {
    near(at(10, 10), yellow)
    near(at(150, 95), red)
  }
})

test("inline SVG, element filters and canvas drawing filters flow through both raster outputs and PDF", async (t) => {
  const page = await open(
    t,
    `<style>
  svg,canvas{display:block;filter:invert()}
  </style>
  <svg xmlns="http://www.w3.org/2000/svg" width="50" height="30"><rect width="50" height="30" fill="red"/></svg>
  <canvas width=70 height=40></canvas>`,
    { svg: true, canvas: true },
  )
  const ctx = page.query("canvas").getContext("2d")
  ctx.fillStyle = "red"
  ctx.filter = "invert(1)"
  ctx.fillRect(0, 0, 30, 40)
  ctx.filter = "none"
  ctx.fillRect(30, 0, 30, 40)
  for (const at of await render(page)) {
    near(at(20, 15), cyan)
    near(at(20, 50), red)
    near(at(50, 50), cyan)
  }
  ctx.fillStyle = "blue"
  ctx.fillRect(0, 0, 60, 40)
  near((await pixels(page.screenshot()))(30, 60), yellow)
})
test("PDF retains link annotations in filtered descendants and selectable text beside the group", async (t) => {
  const page = await open(
    t,
    '<div style="filter:blur(1px)"><a href="https://example.org/filters">Link</a></div><p>Selectable outside</p>',
  )
  const pdf = await page.pdf()
  assert.match(
    execFileSync("pdfinfo", ["-url", "-"], { input: pdf, encoding: "utf8" }),
    /example\.org\/filters/,
  )
  assert.match(execFileSync("pdftotext", ["-", "-"], { input: pdf, encoding: "utf8" }), /Selectable outside/)
})
test("filters stay opt-in and invalid declarations leave rendering usable", async (t) => {
  const source = '<div style="width:60px;height:30px;filter:invert(1);background:red"></div>'
  const page = await open(t, source, { filters: false })
  near((await pixels(page.screenshot()))(20, 10), red)
  const enabled = await open(t, source)
  near((await pixels(enabled.screenshot()))(20, 10), cyan)
  enabled.query("div").style.filter = "url(#unknown)"
  near((await pixels(enabled.screenshot()))(20, 10), red)
})
