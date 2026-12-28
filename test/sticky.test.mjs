import { test } from "node:test"
import { deepEqual, equal, throws } from "node:assert/strict"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { JSDOM } from "jsdom"
import { Page } from "browser-typescript"
import { View } from "../dist/view.js"

const viewport = { width: 300, height: 200 }
const reset = "<!doctype html><style>body{margin:0;font:16px/20px Arial}</style>"

async function open(t, body, css) {
  const p = new Page({ viewport })
  t.after(() => p.close())
  await p.setContent(reset + "<style>" + css + "</style>" + body)
  return p
}

async function pixels(png) {
  const image = await loadImage(png)
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return (x, y) => [...ctx.getImageData(x, y, 1, 1).data]
}

test("a sticky grid item moves its text, absolute children, clip and hit region until the grid ends", async (t) => {
  const page = await open(
    t,
    "<header></header><main><aside>Trail map<i></i></aside><article></article></main><footer></footer>",
    `header{height:60px}main{display:grid;grid-template-columns:120px 1fr;gap:12px;align-items:start}
    article{height:560px}footer{height:300px}
    aside{position:sticky;top:20px;height:80px;background:red;overflow:hidden}
    i{position:absolute;left:100px;top:40px;width:40px;height:20px;background:blue}
    @media (max-width:240px){aside{position:static}}`,
  )
  const aside = page.query("aside"),
    marker = page.query("i")
  const full = page.screenshot({ fullPage: true })
  const original = page.find("map")[0]
  const size = page.documentSize
  equal(size.height, 920)
  equal(original.y, 60)
  page.scrollTo(0, 20)
  equal(aside.getBoundingClientRect().top, 40)
  let onScroll
  page.document.addEventListener("scroll", () => {
    onScroll = marker.getBoundingClientRect().top
  })
  page.scrollTo(0, 180)
  equal(onScroll, 60)
  deepEqual(page.documentSize, size)
  deepEqual(page.boundingBox(aside), { x: 0, y: 200, width: 120, height: 80 })
  equal(aside.getClientRects().item(0).top, 20)
  deepEqual(page.find("map")[0], { ...original, y: 200 })
  equal(page.hitTest(110, 65), marker)
  equal(page.document.elementFromPoint(125, 65), page.query("main"))
  deepEqual(page.inspect(marker).paint.visibleRect, { x: 100, y: 60, width: 20, height: 20 })
  const pixel = await pixels(page.screenshot())
  deepEqual(pixel(110, 65), [0, 0, 255, 255])
  deepEqual(pixel(125, 65), [255, 255, 255, 255])
  deepEqual(pixel(60, 95), [255, 0, 0, 255])
  deepEqual(page.screenshot({ fullPage: true }), full)
  throws(() => page.screenshot({ fullPage: true, scale: 0 }), RangeError)
  equal(marker.getBoundingClientRect().top, 60)
  deepEqual(page.scrollPosition, { x: 0, y: 180 })
  page.scrollTo(0, 575)
  equal(page.boundingBox(aside).y, 540)
  equal(aside.getBoundingClientRect().top, -35)
  equal(page.hitTest(110, 10), marker)
  page.resize({ width: 240, height: 200 })
  equal(page.boundingBox(aside).y, 60)
  page.resize(viewport)
  equal(page.boundingBox(aside).y, 540)
  page.scrollTo(0, 0)
  deepEqual(page.find("map")[0], original)
})

test("sticky headers preserve normal flow, stacking, indexed hits and viewport-fixed descendants", async (t) => {
  const page = await open(
    t,
    "<header>Guide<i></i></header>" + "<div></div>".repeat(64),
    "header{position:sticky;top:0;height:30px;background:red}i{position:fixed;top:3px;right:3px;width:15px;height:15px;background:blue}div{height:20px;background:green}",
  )
  const header = page.query("header")
  equal(page.hitTest(10, 8), header)
  equal(page.find("Guide")[0].y, 0)
  for (const y of [111.75, 812, 1050.25, 0, 1050]) {
    page.scrollTo(0, y)
    equal(page.hitTest(10, 8), header)
    equal(page.find("Guide")[0].y, y)
    equal(page.query("i").getBoundingClientRect().top, 3)
    equal(page.hitTest(285, 8), page.query("i"))
    deepEqual(
      page.hitTestAll(285, 8).map((el) => el.localName),
      y ? ["i", "header", "div", "body", "html"] : ["i", "header", "body", "html"],
    )
    equal(page.boundingBox("div").y, 30)
  }
  const pixel = await pixels(page.screenshot())
  deepEqual(pixel(200, 8), [255, 0, 0, 255])
  deepEqual(pixel(200, 35), [0, 128, 0, 255])
  header.style.position = "static"
  equal(page.find("Guide")[0].y, 0)
  equal(page.hitTest(10, 8).localName, "div")
})

test("bottom and right push a flex item toward the start, percentages resize with the viewport", async (t) => {
  const page = await open(
    t,
    "<main><section></section><aside></aside></main><footer></footer>",
    `main{display:flex;width:800px;height:600px;align-items:flex-end}section{width:600px}
    aside{position:sticky;bottom:10%;right:10%;width:90px;height:40px}
    footer{width:1200px;height:600px}`,
  )
  const box = (x, y) => deepEqual(page.boundingBox("aside"), { x, y, width: 90, height: 40 })
  box(180, 140)
  page.scrollTo(220, 180)
  box(400, 320)
  page.resize({ width: 400, height: 300 })
  box(490, 410)
  page.scrollTo(600, 600)
  box(600, 560)
  page.query("aside").style.inset = "5% auto auto calc(10% + 2px)"
  box(642, 560)
  page.scrollTo(800, 780)
  box(710, 560)
  page.scrollTo(0, 0)
  box(600, 560)
})

test("nested sticky layers respect clip, translations and the nearest overflow container", async (t) => {
  const page = await open(
    t,
    "<main><aside><header>Nested</header></aside></main><footer></footer>",
    `main{height:560px;overflow:clip}aside{height:140px;position:sticky;top:30px}
    header{height:50px;position:sticky;top:42px;transform:translateY(5px)}footer{height:400px}`,
  )
  const top = () => page.query("header").getBoundingClientRect().top
  page.scrollTo(0, 150)
  equal(top(), 47)
  equal(page.find("Nested")[0].y, 197)
  page.scrollTo(0, 510)
  equal(top(), 5)
  equal(page.inspect("header").paint.visibleRect.height, 45)
  page.query("main").style.overflow = "hidden"
  page.scrollTo(0, 150)
  equal(top(), -103)
  page.query("main").style.overflow = "auto"
  equal(top(), -103)
  page.query("main").style.overflow = "visible"
  equal(top(), 47)
})

test("margins constrain travel inside padding, with start winning conflicting insets", async (t) => {
  const page = await open(
    t,
    "<main><header></header></main><footer></footer>",
    `main{height:400px;border:5px solid;padding:15px}
    header{position:sticky;top:10px;margin:20px 10px 25px;height:50px}
    footer{height:600px}`,
  )
  equal(page.boundingBox("header").y, 40)
  page.scrollTo(0, 400)
  equal(page.boundingBox("header").y, 345)
  page.query("header").style.cssText = "height:250px;top:10px;bottom:15px"
  page.scrollTo(0, 60)
  equal(page.boundingBox("header").y, 70)
  page.query("header").style.cssText = "top:auto;bottom:auto"
  equal(page.boundingBox("header").y, 40)
})

test("print snapshots use normal flow for both print and screen styles without disturbing live scroll", (t) => {
  const dom = new JSDOM(
    reset +
      "<style>header{position:sticky;top:20px;height:40px}main{height:750px}</style><header>Guide</header><main></main>",
  )
  const view = new View(dom, viewport, { images: new Map(), sheets: new Map(), fonts: [], errors: [] })
  t.after(() => view.close())
  const header = view.document.querySelector("header")
  view.scroll(0, 220)
  equal(view.rect(header).y, 240)
  for (const media of ["screen", "print"]) {
    equal(view.forMedia(media).boxes.get(header)[0].y, 0)
    equal(view.rect(header).y, 240)
  }
})
