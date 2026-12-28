// Combined capabilities. Run with npm run link:all and Poppler installed.
import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { readFileSync } from "node:fs"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "browser-typescript"
import { assertPreview } from "../scripts/assert-preview.mjs"

const viewport = { width: 320, height: 120 }
const input = new URL("../examples/advanced.html", import.meta.url)
const data = readFileSync(
  new URL("../examples/space-grotesk-latin-700-normal.woff", import.meta.url),
).toString("base64")
const source = `<!doctype html>
<style>
@font-face{font-family:Atlas;src:url(data:font/woff;base64,${data});font-weight:700}
body,p{margin:0;font:700 16px/20px Atlas,Arial}
main{columns:2;column-gap:20px;column-rule:4px solid blue}
aside{width:40px;height:30px;background:red;filter:invert(1)}
</style>
<main><p>One<br>Two<br><span id="third">Three</span><br>Four</p></main><aside></aside>`
function open(t, options = {}) {
  const page = new Page({ viewport, advancedRendering: true, ...options })
  t.after(() => page.close())
  return page
}
async function pixel(bytes, x, y) {
  const image = await loadImage(bytes)
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return [...ctx.getImageData(x, y, 1, 1).data]
}

test("an explicit feature value overrides the group for only that capability", async (t) => {
  for (const name of ["advancedRendering", "fragmentation", "filters", "fontLoading"])
    assert.throws(() => new Page({ [name]: "true" }), new RegExp(name))
  for (const disabled of ["none", "filters", "fragmentation", "fontLoading", "advancedRendering"]) {
    const page = open(t, disabled === "none" ? {} : { [disabled]: false })
    await page.setContent(source)
    assert.deepEqual(page.errors, [])
    const columns = disabled !== "fragmentation" && disabled !== "advancedRendering"
    const filtered = disabled !== "filters" && disabled !== "advancedRendering"
    assert.equal(
      page.document.fonts?.size ?? 0,
      disabled === "fontLoading" || disabled === "advancedRendering" ? 0 : 1,
    )
    assert.equal(page.boundingBox("#third").x, columns ? 170 : 0)
    assert.equal(page.query("p").getClientRects().length, columns ? 2 : 1)
    const png = page.screenshot()
    assert.deepEqual(
      await pixel(png, 10, columns ? 49 : 89),
      filtered ? [0, 255, 255, 255] : [255, 0, 0, 255],
    )
    if (columns) assert.deepEqual(await pixel(png, 160, 7), [0, 0, 255, 255])
  }
})

test("guest font promises are stable and a refresh replaces faces under the same document", async (t) => {
  const page = open(t, { javaScript: { timeoutMs: 5000 } })
  await page.setContent(source)
  const state = await page.evaluate(`(async()=>{
  const set=await document.fonts.ready
  const [face]=await set.load("700 16px Atlas")
  globalThis.firstFace=face
  return [set.ready===document.fonts.ready,face.loaded===face.load(),face.loaded===face.loaded,await face.loaded===face, set.has(face)]
 })()`)
  assert.deepEqual(state, [true, true, true, true, true])
  const first = page.document.fonts
  const face = [...first][0]
  assert.equal(face.loaded, face.load())
  const png = page.screenshot()
  await page.refreshAssets()
  assert.equal(first, page.document.fonts)
  assert.equal(first.has(face), false)
  assert.deepEqual(
    await page.evaluate(
      "[document.fonts.has(firstFace),document.fonts.size,[...document.fonts][0]===firstFace]",
    ),
    [false, 1, false],
  )
  assert.deepEqual(page.screenshot(), png)
})

test("a filtered live canvas invalidates repeated captures when its pixels or frame change", async (t) => {
  const page = open(t, { graphics: true, canvas: true, javaScript: true })
  await page.setContent(
    `<style>body{margin:0}canvas{filter:invert(1);display:block}</style><canvas width="45" height="30"></canvas>`,
  )
  const ctx = page.query("canvas").getContext("2d")
  for (const renderer of ["native", "skia-typescript"]) {
    const capture = () => page.screenshot({ renderer })
    ctx.fillStyle = "red"
    ctx.fillRect(0, 0, 45, 30)
    const first = capture()
    assert.deepEqual(await pixel(first, 12, 16), [0, 255, 255, 255])
    assert.deepEqual(capture(), first)
    first.fill(0)
    assert.deepEqual(await pixel(capture(), 12, 16), [0, 255, 255, 255])
    await page.evaluate(
      '(()=>{const c=document.querySelector("canvas").getContext("2d");c.fillStyle="blue";c.fillRect(0,0,45,30)})()',
    )
    assert.deepEqual(await pixel(capture(), 12, 16), [255, 255, 0, 255])
    ctx.clearRect(0, 0, 45, 30)
    assert.deepEqual(await pixel(capture(), 12, 16), [255, 255, 255, 255])
  }
  ctx.fillStyle = "blue"
  ctx.fillRect(0, 0, 45, 30)
  const motion = page.animate(
    "canvas",
    [{ transform: "translateX(0px)" }, { transform: "translateX(100px)" }],
    { duration: 1000, fill: "both" },
  )
  const start = page.screenshot({ time: 0 })
  const midpoint = page.screenshot({ time: 500 })
  assert.notDeepEqual(midpoint, start)
  assert.deepEqual(await pixel(midpoint, 65, 12), [255, 255, 0, 255])
  assert.deepEqual(page.screenshot({ time: 0 }), start)
  motion.cancel()
})

test("the coastal journal reproduces its preview, splits stories and prints just the compass as pixels", async (t) => {
  const page = open(t, {
    viewport: { width: 960, height: 880 },
    graphics: true,
    textLayout: "text-layout-typescript",
    renderer: "skia-typescript",
    fileRoot: dirname(fileURLToPath(input)),
  })
  await page.goto(input)
  assert.deepEqual(page.errors, [])
  await assertPreview(
    page.screenshot(),
    readFileSync(new URL("../examples/tides.png", import.meta.url)),
    "Coastal journal",
  )
  for (const story of page.queryAll(".story p")) {
    const [left, right] = story.getClientRects()
    assert.deepEqual([left.x, left.width, right.x, right.width], [48, 406, 506, 406])
    assert.equal(left.top, right.top)
  }
  const pdf = await page.pdf({ format: { width: 720, height: 660 } })
  const read = (name, ...args) => execFileSync(name, [...args, "-"], { input: pdf }).toString()
  assert.match(read("pdfinfo"), /^Pages:\s+2$/m)
  const pages = read("pdftotext", "-layout", "-").split("\f")
  assert.match(pages[0], /The turning tide/)
  assert.match(pages[1], /Reading the water/)
  assert.match(read("pdffonts"), /SpaceGrotesk-Bold/)
  const images = read("pdfimages", "-list")
    .split("\n")
    .filter((row) => /^\s*\d+\s+\d+\s+image\s+/.test(row))
  assert.equal(images.length, 1)
  assert.match(images[0], /image\s+88\s+88/)
  await page.click('a[href="#chart"]')
  assert.equal(page.scrollPosition.y, 880)
  assert.equal(page.hitTest(90, 142).localName, "h2")
  await page.click('a[href="#coast"]')
  assert.equal(page.scrollPosition.y, 0)
})
