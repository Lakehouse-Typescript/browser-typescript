import { test } from "node:test"
import { deepEqual, equal } from "node:assert/strict"
import { Page } from "browser-typescript"

async function page(t, body, css) {
  const p = new Page({ viewport: { width: 400, height: 240 } })
  t.after(() => p.close())
  await p.setContent("<!doctype html><style>body{margin:0}" + css + "</style>" + body)
  return p
}

test("relative insets on descendants of inline fragments use the surrounding block's size", async (t) => {
  const p = await page(
    t,
    "<main><span><span><section></section></span></span></main>",
    "main{width:160px;height:80px}main>span{position:relative;left:80px;top:40px}section{width:42px;height:32px;position:relative;top:-50%;left:-50%}",
  )
  deepEqual(p.boundingBox("section"), { x: 0, y: 0, width: 42, height: 32 })
  p.query("main").style.cssText = "width:100px;height:60px"
  deepEqual(p.boundingBox("section"), { x: 30, y: 10, width: 42, height: 32 })
})

test("percentage relative offsets remain indefinite under auto height even after a minimum applies", async (t) => {
  const p = await page(
    t,
    "<main><div></div></main>",
    "main{min-height:100px}div{position:relative;height:60px;top:25%;left:10%}",
  )
  equal(p.boundingBox("main").height, 100)
  equal(p.boundingBox("div").x, 40)
  equal(p.boundingBox("div").y, 0)
  p.query("div").style.cssText = "top:calc(50% + 10px);bottom:12px"
  equal(p.boundingBox("div").y, -12)
  p.query("main").style.height = "120px"
  equal(p.boundingBox("div").y, 70)
})

test("intrinsic block and flex sizing preserve fixed calc margin terms without resolving cyclic percentages", async (t) => {
  const p = await page(
    t,
    "<main><div></div></main><section><div></div></section>",
    "main,section{width:min-content;height:30px}section{display:flex}div{height:20px;margin-left:calc(10% + 45px);margin-right:calc(5% + 15px)}",
  )
  for (const selector of ["main", "section"]) {
    equal(p.boundingBox(selector).width, 60)
    equal(p.boundingBox(selector + " div").x, 51)
    p.query(selector).style.width = "200px"
    equal(p.boundingBox(selector + " div").x, 65)
  }
})

test("splitting a line into plain inline fragments preserves its painted baseline", async (t) => {
  const p = await page(t, "<section>Filler text Filler text</section>", "section{font:16px Times New Roman}")
  const expected = p.screenshot()
  p.query("section").innerHTML = "<span>Filler text</span> <span>Filler text</span>"
  deepEqual(p.screenshot(), expected)
})

test("translations use the element's own dimensions and leave its flow slot unchanged", async (t) => {
  const p = await page(
    t,
    "<div>Item</div><section></section>",
    "div{width:100px;height:40px;padding:8px;border:2px solid;translate:25% 50%;transform:translateX(calc(50% - 10px)) translateY(25%) translate(3px,-5px)}section{height:15px}",
  )
  const el = p.query("div")
  deepEqual(p.boundingBox(el), { x: 83, y: 40, width: 120, height: 60 })
  deepEqual(p.inspect(el).layout.translation, { x: 83, y: 40 })
  equal(p.boundingBox("section").y, 60)
  equal(el.offsetWidth, 120)
  equal(el.getClientRects()[0].left, 83)
  equal(p.find("Item")[0].x, 93)
  el.style.translate = "none"
  el.style.transformBox = "content-box"
  el.style.transform = "translate3d(50%,25%,0) translateZ(0)"
  deepEqual(p.boundingBox(el), { x: 50, y: 10, width: 120, height: 60 })
  el.style.transform = "rotate(90deg) translateX(20px)"
  equal(p.boundingBox(el).x, 0)
  equal(p.inspect(el).layout.translation, undefined)
})

test("translated ancestors contain fixed and absolute boxes, even across positioned descendants", async (t) => {
  const p = await page(
    t,
    "<div><main><aside></aside></main><footer></footer></div>",
    "body{height:640px}div{width:150px;height:80px;border:2px solid;padding:8px;transform:translate(20px,70px)}main{position:relative;padding:5px;width:30px;height:40px}aside{position:fixed;left:50%;top:10px;width:20px;height:12px}footer{position:absolute;left:10px;top:50%;width:20px;height:12px}",
  )
  const child = p.query("aside")
  deepEqual(p.boundingBox(child), { x: 105, y: 82, width: 20, height: 12 })
  deepEqual(p.boundingBox("footer"), { x: 32, y: 120, width: 20, height: 12 })
  const info = p.inspect(child)
  deepEqual(info.layout.containingBlock, {
    type: "padding-box",
    element: "div",
    rect: { x: 22, y: 72, width: 166, height: 96 },
  })
  equal(info.paint.fixed, false)
  p.scrollTo(0, 55)
  equal(child.getBoundingClientRect().top, 27)
  equal(p.boundingBox(child).y, 82)
  p.query("div").style.transform = "translateX(0)"
  equal(p.boundingBox(child).x, 85)
  p.query("div").style.transform = "none"
  equal(p.boundingBox(child).x, 200)
  equal(child.getBoundingClientRect().top, 10)
  equal(p.inspect(child).paint.fixed, true)
})

test("translations skip non-replaced inline fragments and honor transformed fixed elements", async (t) => {
  const p = await page(
    t,
    "<span>Hello</span><div>Fixed</div>",
    "span{transform:translateX(40px)}div{position:fixed;left:5px;top:0;margin-left:5px;transform:translate(10px,200px)}",
  )
  equal(p.boundingBox("span").x, 0)
  equal(p.query("div").getBoundingClientRect().left, 20)
  equal(p.query("div").getBoundingClientRect().top, 200)
  p.query("span").style.display = "inline-block"
  equal(p.boundingBox("span").x, 40)
})

test("negative translations move block overflow and preserve the original line box", async (t) => {
  const p = await page(
    t,
    "<main><span></span></main>",
    "main{width:80px;height:40px}span{display:inline-block;vertical-align:top;width:575px;height:415px;transform:translate(-200px,-180px);margin:0 30px 15px 5px}",
  )
  deepEqual(p.boundingBox("span"), { x: -195, y: -180, width: 575, height: 415 })
  deepEqual(p.documentSize, { width: 610, height: 430 })
  const full = Buffer.from(p.screenshot({ fullPage: true }))
  equal(full.readUInt32BE(16), 610)
  equal(full.readUInt32BE(20), 430)
  p.scrollTo(1000, 1000)
  deepEqual(p.scrollPosition, { x: 210, y: 190 })
  const main = p.query("main")
  main.style.transform = "translate(-30px,-10px)"
  deepEqual(p.documentSize, { width: 580, height: 420 })
  deepEqual(p.scrollPosition, { x: 180, y: 180 })
  main.style.overflowY = "clip"
  deepEqual(p.documentSize, { width: 580, height: 240 })
  main.style.overflow = "hidden"
  deepEqual(p.documentSize, { width: 400, height: 240 })
  main.style.cssText = "position:fixed"
  deepEqual(p.documentSize, { width: 400, height: 240 })
  main.style.cssText = ""
  const child = p.query("span")
  child.style.transform = "translate(100px,50px)"
  deepEqual(p.documentSize, { width: 680, height: 465 })
  child.style.cssText = "display:block;margin:0;width:800px;height:440px;transform:translate(-150px,-100px)"
  deepEqual(p.documentSize, { width: 650, height: 340 })
})

test("full-page text height follows ordinary line advances", async (t) => {
  const p = await page(
    t,
    "<main>" + Array(16).fill("one <span>two</span>").join("<br>") + "</main>",
    "main{font:16px/20px Arial}",
  )
  deepEqual(p.documentSize, { width: 400, height: 320 })
  equal(Buffer.from(p.screenshot({ fullPage: true })).readUInt32BE(20), 320)
})
