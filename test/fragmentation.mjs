// Local integration suite with the CSS fragmentation and PDF peers plus Poppler.
import { test } from "node:test"
import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page, renderPDF } from "browser-typescript"
const viewport = { width: 420, height: 180 }
const base =
  "<!doctype html><style>body,p,h3{margin:0;font:16px/20px Arial}main{columns:2;column-gap:20px}</style>"
const lines = (n) =>
  Array.from(
    { length: n },
    (_, i) => '<span id="L' + (i + 1) + '">Line' + String.fromCharCode(65 + i) + "</span>",
  ).join("<br>")
const rects = (element) =>
  Array.from(element.getClientRects(), ({ x, y, width, height }) => [x, y, width, height])
const paper = { width: 180, height: 60 }
const printOptions = { fragmentation: true, viewport: { width: 240, height: 120 }, format: paper }
const poppler = (name, args, input) => execFileSync(name, args, { input, maxBuffer: 16 * 1024 * 1024 })
const extract = (pdf) =>
  poppler("pdftotext", ["-layout", "-", "-"], pdf)
    .toString()
    .split("\f")
    .slice(0, -1)
    .map((s) => s.replace(/\s+/g, " ").trim())
const raster = (pdf) => poppler("pdftoppm", ["-singlefile", "-png", "-r", "96", "-"], pdf)
async function pixels(bytes) {
  const image = await loadImage(bytes),
    ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
}
async function open(t, html, options = {}) {
  const page = new Page({ viewport, fragmentation: true, ...options })
  t.after(() => page.close())
  await page.setContent(base + html)
  return page
}
test("columns keep DOM reading order, expose separate rectangles and accept input after reflow", async (t) => {
  const page = await open(t, "<main><p>" + lines(5) + "</p></main>")
  assert.deepEqual(page.boundingBox("main"), { x: 0, y: 0, width: 420, height: 60 })
  assert.deepEqual(rects(page.query("p")), [
    [0, 0, 200, 60],
    [220, 0, 200, 40],
  ])
  assert.equal(page.text("p"), "LineA\nLineB\nLineC\nLineD\nLineE")
  assert.equal(page.find("LineD")[0].x, 220)
  const target = page.query("#L4")
  assert.equal(page.hitTest(225, 9), target)
  let clicked = false
  target.onclick = () => {
    clicked = true
  }
  await page.clickAt(225, 9)
  assert(clicked)
  page.query("main").style.columnCount = "1"
  assert.equal(page.boundingBox("main").height, 100)
  assert.equal(page.find("LineD")[0].x, 0)
  assert.equal(rects(page.query("p")).length, 1)
})
test("sequential columns split a padded paragraph at whole lines and create overflow columns", async (t) => {
  const page = await open(
    t,
    '<main style="height:80px;column-fill:auto"><p style="padding:8px">' + lines(9) + "</p></main>",
  )
  assert.deepEqual(rects(page.query("p")), [
    [0, 0, 200, 80],
    [220, 0, 200, 80],
    [440, 0, 200, 48],
  ])
  assert.equal(page.boundingBox("#L4").x, 228)
  assert.equal(page.boundingBox("#L8").x, 448)
  assert.equal(page.text("p").split("\n").length, 9)
})
test("preferred width, RTL placement, nested keeps and column-only breaks are contextual", async (t) => {
  const page = await open(
    t,
    '<main style="columns:120px 5;direction:rtl;height:100px;column-fill:auto"><div style="height:40px"></div><p style="break-inside:avoid-column">' +
      lines(4) +
      '</p><div id="end" style="height:30px;break-before:column"></div></main>',
  )
  const width = (420 - 40) / 3
  assert(Math.abs(page.boundingBox("p").x - width - 20) < 0.001)
  assert.equal(page.boundingBox("#end").x, 0)
  assert.equal(page.boundingBox("#end").y, 0)
  page.query("#end").style.breakBefore = "page"
  assert.equal(page.boundingBox("#end").x, 0)
  assert.equal(page.boundingBox("#end").height, 100)
  assert.deepEqual(
    rects(page.query("#end")).map(([, y, , h]) => [y, h]),
    [
      [80, 20],
      [0, 10],
    ],
  )
  assert.equal(rects(page.query("#end")).length, 2)
})
test("ordinary block extents split, while composed column spans and rules paint across output paths", async (t) => {
  const page = await open(
    t,
    '<main style="column-rule:4px solid red"><div style="height:60px;background:#00f"></div><h3 style="column-span:all;height:25px;background:#0f0">Full width</h3><p>' +
      lines(5) +
      "</p></main>",
  )
  assert.deepEqual(rects(page.query("div")), [
    [0, 0, 200, 30],
    [220, 0, 200, 30],
  ])
  assert.deepEqual(page.boundingBox("h3"), { x: 0, y: 30, width: 420, height: 25 })
  assert.equal(page.boundingBox("main").height, 115)
  for (const bytes of [
    page.screenshot(),
    page.screenshot({ renderer: "skia-typescript" }),
    raster(await page.pdf()),
  ]) {
    const at = await pixels(bytes)
    assert.deepEqual(at(210, 18), [255, 0, 0, 255])
    assert.deepEqual(at(210, 38), [0, 255, 0, 255])
    assert.deepEqual(at(210, 85), [255, 0, 0, 255])
    assert.deepEqual(at(228, 18), [0, 0, 255, 255])
  }
})
test("paper ranges honor inherited line minima, neighboring headings and nested keep groups", async () => {
  const cases = [
    ["<p>" + lines(5) + "</p>", ["LineA LineB LineC", "LineD LineE"]],
    ['<section style="widows:3"><p>' + lines(5) + "</p></section>", ["LineA LineB", "LineC LineD LineE"]],
    ['<section style="height:60px">Header</section><p>' + lines(3) + "</p>", ["Header", "LineA LineB LineC"]],
    [
      '<section style="height:40px">Top</section><h3 style="break-after:avoid">Heading</h3><p>' +
        lines(3) +
        "</p>",
      ["Top", "Heading LineA LineB LineC"],
    ],
    [
      '<div style="height:40px">Top</div><section style="break-inside:avoid"><p>' +
        lines(3) +
        "</p></section>",
      ["Top", "LineA LineB LineC"],
    ],
    ['<div style="page-break-after:always">Top</div><p>Bottom</p>', ["Top", "Bottom"]],
    ['<div>Top</div><p style="break-before:column">Bottom</p>', ["Top Bottom"]],
  ]
  for (const [body, want] of cases)
    assert.deepEqual(extract(await renderPDF(base + body, printOptions)), want, body)
})
test("page parity inserts a blank sheet and resolves internal and external links after pagination", async () => {
  const pdf = await renderPDF(
    base +
      '<p><a href="#jump">Go</a></p><p id="jump" style="break-before:right"><a href="https://example.org/landing">Target</a></p>',
    printOptions,
  )
  assert.deepEqual(extract(pdf), ["Go", "", "Target"])
  const destinations = poppler("pdfinfo", ["-dests", "-"], pdf).toString()
  assert.match(destinations, /\n\s*3\s+\[ XYZ/)
  assert.match(
    poppler("pdfinfo", ["-url", "-"], pdf).toString(),
    /3\s+Annotation\s+https:\/\/example.org\/landing/,
  )
})
test("each print job can select its layout without changing screen geometry", async (t) => {
  for (const enabled of [false, true]) {
    const page = await open(t, "<main><p>" + lines(6) + "</p></main>", { fragmentation: enabled })
    assert.equal(page.boundingBox("main").height, enabled ? 60 : 120)
    const withColumns = await pixels(raster(await page.pdf({ fragmentation: true })))
    const withoutColumns = await pixels(raster(await page.pdf({ fragmentation: false })))
    const ink = (at, x) => {
      for (let i = 0; i < 60; i++) for (let y = 0; y < 20; y++) if (at(x + i, y)[0] < 180) return true
      return false
    }
    assert(ink(withColumns, 220))
    assert(!ink(withoutColumns, 220))
    assert.equal(page.boundingBox("main").height, enabled ? 60 : 120)
  }
})
