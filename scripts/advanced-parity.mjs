// Local cross-engine check. Ahem gives every "i" a full square advance, so the
// measured label widths and interior ink probes also verify @font-face loading.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { chromium, firefox, webkit } from "playwright"
import { Page } from "../dist/index.js"

const font = readFileSync(new URL("../test/wpt/fonts/Ahem.ttf", import.meta.url)).toString("base64")
const source = `<!doctype html>
<style>
  @font-face {font-family:Atlas;src:url(data:font/ttf;base64,${font}) format("truetype")}
  body {margin:0;padding:20px;background:#f4f3ee}
  main {columns:2;column-gap:32px;column-rule:4px solid #19394d;column-fill:auto;
        height:120px;background:#e2e9ed}
  section {height:60px;break-inside:avoid;font:20px/24px Atlas;color:#19394d}
  span {display:inline-block;vertical-align:top;white-space:nowrap}
  #a {background:#86d4bf}
  #b {background:#d64b32;filter:invert(1)}
  #c {background:#f3b531;filter:grayscale(1)}
  #d {background:#425175;filter:brightness(1.2) contrast(0.8)}
</style>
<body id="paper"><main id="columns">
  <section id="a"><span id="left">iiii</span></section>
  <section id="b"></section>
  <section id="c"><span id="right">iii</span></section>
  <section id="d"></section>
</main></body>`
const widths = [400, 640]
const height = 180
const ids = ["columns", "a", "b", "c", "d", "left", "right"]
function probes(width) {
  const mid = width / 2
  return {
    paper: [10, 80],
    gap: [mid + 9, 48],
    ruleTop: [mid, 24],
    ruleBottom: [mid, 136],
    first: [48, 68],
    second: [48, 102],
    third: [mid + 50, 68],
    fourth: [mid + 50, 102],
    firstGlyph: [30, 32],
    lastGlyph: [90, 32],
    afterLeft: [110, 32],
    filteredGlyph: [mid + 66, 32],
    afterRight: [mid + 86, 32],
  }
}
async function sample(bytes, width, points) {
  const image = await loadImage(bytes)
  assert.deepEqual([image.width, image.height], [width, height])
  const ctx = createCanvas(width, height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return Object.fromEntries(
    Object.entries(points).map(([key, [x, y]]) => [key, Array.from(ctx.getImageData(x, y, 1, 1).data)]),
  )
}
const frames = new Map()
for (const width of widths) {
  const page = new Page({ viewport: { width, height }, advancedRendering: true })
  try {
    await page.setContent(source)
    assert.deepEqual(page.errors, [])
    assert.equal(page.document.fonts.size, 1)
    const points = probes(width),
      boxes = {},
      hits = {},
      colors = {}
    for (const id of ids) boxes[id] = page.boundingBox("#" + id)
    assert.equal(boxes.left.width, 80)
    assert.equal(boxes.right.width, 60)
    for (const [key, [x, y]] of Object.entries(points)) hits[key] = page.hitTest(x, y)?.id
    for (const renderer of ["native", "skia-typescript"])
      colors[renderer] = await sample(page.screenshot({ renderer }), width, points)
    frames.set(width, { boxes, hits, colors })
  } finally {
    page.close()
  }
}

let rectangles = 0,
  hitTests = 0,
  pixels = 0
const differences = []
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 })
    for (const width of widths) {
      const label = engine.name() + " at " + width + "px"
      await page.setViewportSize({ width, height })
      await page.setContent(source)
      const points = probes(width)
      const expected = await page.evaluate(
        async ({ ids, points }) => {
          const faces = await document.fonts.load("20px Atlas", "iiii")
          await document.fonts.ready
          const boxes = {},
            hits = {}
          for (const id of ids) {
            const { x, y, width, height } = document.getElementById(id).getBoundingClientRect()
            boxes[id] = { x, y, width, height }
          }
          for (const [key, [x, y]] of Object.entries(points)) hits[key] = document.elementFromPoint(x, y)?.id
          return { boxes, hits, loaded: faces.length }
        },
        { ids, points },
      )
      assert.equal(expected.loaded, 1, label)
      const colors = await sample(await page.screenshot(), width, points)
      const actual = frames.get(width)
      for (const id of ids) {
        rectangles++
        const a = actual.boxes[id],
          b = expected.boxes[id]
        if (!a || Object.keys(b).some((k) => Math.abs(a[k] - b[k]) > 0.06))
          differences.push([label, id, "box", a, b])
      }
      for (const key in points) {
        hitTests++
        if (actual.hits[key] !== expected.hits[key])
          differences.push([label, key, "hit", actual.hits[key], expected.hits[key]])
        for (const [renderer, samples] of Object.entries(actual.colors)) {
          pixels++
          const a = samples[key],
            b = colors[key]
          if (b.some((value, i) => Math.abs(a[i] - value) > 2)) differences.push([label, key, renderer, a, b])
        }
      }
    }
    console.log(engine.name(), browser.version(), widths.join("px, ") + "px")
  } finally {
    await browser.close()
  }
}
if (differences.length) console.error(differences.slice(0, 20))
assert.equal(differences.length, 0, "Combined rendering comparisons failed")
console.log(
  rectangles + " rectangles, " + hitTests + " hit tests and " + pixels + " interior RGBA samples passed",
)
