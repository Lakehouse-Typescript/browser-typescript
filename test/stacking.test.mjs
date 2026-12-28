import { test } from "node:test"
import { deepEqual, equal, ok } from "node:assert/strict"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "browser-typescript"

async function open(t, html, css) {
  const page = new Page({ viewport: { width: 320, height: 160 } })
  t.after(() => page.close())
  await page.setContent(`<!doctype html><style>body{margin:0;height:120px}main{width:80px;height:60px;background:blue}
    div,aside{position:absolute;top:0;left:0;width:130px;height:60px;background:red}
    ${css}</style>${html}`)
  return page
}

function stack(page, x = 40, y = 25) {
  return page.hitTestAll(x, y).map((el) => el.id || el.localName)
}

async function pixel(page, x, y) {
  const image = await loadImage(page.screenshot())
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return [...ctx.getImageData(x, y, 1, 1).data]
}

test("negative layers paint behind ordinary ancestors but above a stacking context background", async (t) => {
  const page = await open(t, "<main><div></div></main>", "main{position:relative}div{z-index:-1}")
  const clicks = []
  page.document.addEventListener("click", (event) => clicks.push(event.target.localName))
  deepEqual(stack(page), ["main", "body", "div", "html"])
  deepEqual(await pixel(page, 40, 25), [0, 0, 255, 255])
  const child = page.inspect("div")
  ok(child.paint.order < page.inspect("body").paint.order)
  equal(child.layout.containingBlock.element, "main")
  await page.clickAt(40, 25)
  page.query("main").style.zIndex = "0"
  deepEqual(stack(page), ["div", "main", "body", "html"])
  deepEqual(await pixel(page, 40, 25), [255, 0, 0, 255])
  ok(page.inspect("div").paint.order > page.inspect("main").paint.order)
  await page.clickAt(40, 25)
  deepEqual(clicks, ["main", "div"])
})

test("positive layers cross auto ancestors and stay inside isolated contexts", async (t) => {
  const page = await open(
    t,
    "<main><section><div></div></section></main><aside></aside>",
    "section{height:60px}div{z-index:7}aside{z-index:2;background:green}",
  )
  const main = page.query("main")
  for (const css of ["", "position:relative", "z-index:0", "position:absolute;z-index:auto"]) {
    main.style.cssText = css
    deepEqual(stack(page), ["div", "aside", "section", "main", "body", "html"], css)
    equal(page.hitTest(40, 25), page.query("div"))
  }
  for (const css of [
    "isolation:isolate",
    "position:relative;z-index:0",
    "position:fixed",
    "position:sticky",
    "opacity:50%",
    "transform:translate(0)",
  ]) {
    main.style.cssText = css
    deepEqual(stack(page), ["aside", "div", "section", "main", "body", "html"], css)
    equal(page.hitTest(40, 25), page.query("aside"))
  }
})

test("promoted layers retain rounded clips and containing blocks", async (t) => {
  const page = await open(
    t,
    "<main><section><div></div></section></main>",
    "main{position:relative;overflow:hidden;border-radius:25px}div{z-index:-1}",
  )
  deepEqual(stack(page, 2, 2), ["body", "html"])
  deepEqual(stack(page), ["main", "body", "div", "html"])
  deepEqual(stack(page, 100, 25), ["body", "html"])
  const { layout, paint } = page.inspect("div")
  equal(layout.containingBlock.element, "main")
  equal(paint.clips.length, 1)
  equal(paint.clips[0].rounded, true)
  deepEqual(paint.visibleRect, { x: 0, y: 0, width: 80, height: 60 })
  page.query("div").style.zIndex = "1"
  deepEqual(await pixel(page, 40, 25), [255, 0, 0, 255])
  deepEqual(await pixel(page, 100, 25), [255, 255, 255, 255])
  deepEqual(await pixel(page, 2, 2), [255, 255, 255, 255])
})

test("equal layers use tree order even with deferred absolute layout", async (t) => {
  const page = await open(
    t,
    "<div></div><main><aside></aside></main>",
    "main{position:relative}div,aside{z-index:1}",
  )
  deepEqual(stack(page), ["aside", "div", "main", "body", "html"])
  page.query("main").style.zIndex = "1"
  deepEqual(stack(page), ["aside", "main", "div", "body", "html"])
})

test("flex and grid items can establish a context without positioning", async (t) => {
  const page = await open(
    t,
    "<main><section><div></div></section></main><aside></aside>",
    "main{display:flex}section{width:80px;height:60px;z-index:0}div{z-index:7}aside{z-index:2}",
  )
  for (const display of ["flex", "grid"]) {
    page.query("main").style.display = display
    page.query("section").style.zIndex = "0"
    deepEqual(stack(page), ["aside", "div", "section", "main", "body", "html"])
    page.query("section").style.zIndex = "auto"
    deepEqual(stack(page), ["div", "aside", "section", "main", "body", "html"])
  }
})

test("out-of-flow layers use order zero between flex and grid items", async (t) => {
  const page = await open(
    t,
    "<main><div id=a></div><div id=b></div><div id=c></div></main>",
    `main{position:relative}div{position:relative;width:80px;height:60px;z-index:1;grid-area:1/1;margin-right:-80px}
    #a{order:2}#b{order:-1}#c{position:absolute;order:3}`,
  )
  for (const display of ["flex", "grid"]) {
    page.query("main").style.display = display
    deepEqual(stack(page), ["a", "c", "b", "main", "body", "html"])
  }
})

test("an absolute layer and its descendants escape clips below their containing block", async (t) => {
  const page = await open(
    t,
    "<main><section><div><aside></aside></div></section></main>",
    "main{position:relative}section{width:30px;height:30px;overflow:hidden}aside{background:green;z-index:1}",
  )
  deepEqual(stack(page), ["aside", "div", "main", "body", "html"])
  deepEqual(page.inspect("aside").paint.clips, [])
  deepEqual(await pixel(page, 40, 25), [0, 128, 0, 255])
  page.query("section").style.position = "relative"
  deepEqual(stack(page), ["main", "body", "html"])
  deepEqual(await pixel(page, 40, 25), [0, 0, 255, 255])
})

test("large promoted groups follow sticky movement and refresh cached clips", async (t) => {
  const page = await open(
    t,
    "<main>" + "<section></section>".repeat(64) + "<header><aside></aside></header></main>",
    `main{height:1000px}section{position:relative;width:20px;height:1px}
    header{position:sticky;top:0;overflow:hidden;width:80px;height:40px;border-radius:15px;z-index:1}`,
  )
  equal(page.hitTest(40, 75), page.query("aside"))
  for (const y of [300.5, 706, 100, 0]) {
    page.scrollTo(0, y)
    const top = y ? 0 : 64
    equal(page.hitTest(40, top + 10), page.query("aside"))
    equal(stack(page, 1, top + 1).includes("aside"), false)
  }
})
