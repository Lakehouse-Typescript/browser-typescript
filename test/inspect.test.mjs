import assert from "node:assert/strict"
import { test } from "node:test"
import { Page } from "browser-typescript"

async function documentPage(t, html, css = "") {
  const page = new Page({ viewport: { width: 400, height: 200 } })
  t.after(() => page.close())
  await page.setContent("<!doctype html><style>body{margin:0;font:16px/20px Arial}" + css + "</style>" + html)
  return page
}

test("inspection follows the cascade through percentage sizing, padding and both clamps", async (t) => {
  const p = await documentPage(
    t,
    '<main><article id="tile" class="large featured">Hi</article></main>',
    "main{width:320px}article{width:75%;max-width:180px;min-height:62px;padding:4px 6px;border:2px solid}",
  )
  const original = p.screenshot()
  const result = p.inspect("#tile", { properties: ["width", "max-width"] })
  assert.deepEqual(result.element, { tag: "article", id: "tile", classes: ["large", "featured"] })
  assert.deepEqual(result.style, p.style("#tile"))
  assert.equal(result.cascade.width.winner.selector, "article")
  assert.deepEqual(Object.keys(result.cascade).sort(), ["max-width", "width"])
  assert.deepEqual(result.box, p.boundingBox("#tile"))
  assert.deepEqual(result.layout.width, {
    value: "75%",
    source: "specified",
    basis: 320,
    preferred: 256,
    extras: 16,
    min: 16,
    max: 196,
    beforeClamp: 256,
    clampedBy: "max",
    used: 196,
    content: 180,
  })
  assert.deepEqual(result.layout.height, {
    value: "auto",
    source: "content",
    basis: null,
    preferred: null,
    extras: 12,
    min: 74,
    max: null,
    beforeClamp: 32,
    clampedBy: "min",
    used: 74,
    content: 62,
  })
  assert.deepEqual(result.fragments[0].content, { x: 8, y: 6, width: 180, height: 62 })
  assert.deepEqual(result.layout.containingBlock, {
    element: "main",
    type: "content-box",
    rect: p.boundingBox("main"),
  })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
  result.style.width = "0"
  result.fragments[0].content.width = 0
  assert.deepEqual(p.screenshot(), original)
  assert.equal(p.inspect("#tile").fragments[0].content.width, 180)
  const tile = p.query("#tile")
  tile.style.cssText = "width:25%; box-sizing:border-box"
  const updated = p.inspect(tile)
  assert.equal(updated.layout.width.used, 80)
  assert.equal(updated.layout.width.content, 64)
  assert.equal(updated.layout.width.clampedBy, null)
  assert.equal(updated.layout.boxSizing, "border-box")
})

test("positioned children use the nearest positioned padding box and the fixed viewport", async (t) => {
  const p = await documentPage(
    t,
    "<main><section><aside></aside></section></main><footer><b>Hi</b></footer>",
    "body{height:800px}main{position:relative;width:320px;height:100px;padding:10px;border:2px solid}section{width:90px}aside{position:absolute;inset:5px 15px 10px 25px}footer{position:fixed;left:10px;top:15px;width:50%;height:40px}",
  )
  const item = p.inspect("aside")
  assert.deepEqual(item.layout.containingBlock, {
    type: "padding-box",
    element: "main",
    rect: { x: 2, y: 2, width: 340, height: 120 },
  })
  assert.equal(item.layout.participation, "out-of-flow")
  assert.equal(item.layout.width.source, "insets")
  assert.deepEqual(item.box, { x: 27, y: 7, width: 300, height: 105 })
  p.scrollTo(0, 250)
  const fixed = p.inspect("footer")
  assert.deepEqual(fixed.layout.containingBlock, {
    type: "viewport",
    element: null,
    rect: { x: 0, y: 250, width: 400, height: 200 },
  })
  assert.deepEqual(fixed.box, { x: 10, y: 265, width: 200, height: 40 })
  assert.deepEqual(fixed.fragments[0].clientRect, { x: 10, y: 15, width: 200, height: 40 })
  assert.equal(p.inspect("b").paint.fixed, true)
  assert.deepEqual(p.inspect("b").layout.containingBlock.rect, fixed.box)
  assert.equal(p.inspect("aside").paint.visibleRect, null)
  assert.equal(p.inspect("aside").paint.order, item.paint.order)
})

test("flex tracing captures the final allocation after a sibling hits its maximum", async (t) => {
  const p = await documentPage(
    t,
    "<main><div></div><article>Item</article></main>",
    "main{display:flex;width:300px;gap:10px;height:80px}main>*{flex:1 1 100px;min-width:0}div{max-width:120px}",
  )
  assert.equal(p.inspect("main").layout.formattingContext, "flex")
  const result = p.inspect("article")
  assert.equal(result.layout.participation, "flex-item")
  assert.equal(result.layout.width.source, "allocated")
  assert.deepEqual(result.layout.flex, {
    axis: "width",
    line: 1,
    base: 100,
    grow: 1,
    shrink: 1,
    min: 0,
    max: null,
    size: 170,
  })
  assert.equal(result.layout.height.used, 80)
  assert.equal(result.layout.width.used, result.box.width)
})

test("grid tracing preserves the first width calculation when row heights are resolved", async (t) => {
  const p = await documentPage(
    t,
    "<main><div></div></main>",
    "main{display:grid;grid-template-columns:100px 120px 80px;grid-template-rows:40px 80px;gap:10px}div{grid-column:2 / 4;grid-row:2;width:50%;height:50%;max-width:60px}",
  )
  const { layout, box } = p.inspect("div")
  assert.deepEqual(layout.grid, { column: 2, row: 2, columnSpan: 2, rowSpan: 1 })
  assert.equal(layout.participation, "grid-item")
  assert.deepEqual(layout.containingBlock, {
    element: "main",
    type: "grid-area",
    rect: { x: 110, y: 50, width: 210, height: 80 },
  })
  assert.equal(layout.width.basis, 210)
  assert.equal(layout.width.beforeClamp, 105)
  assert.equal(layout.width.clampedBy, "max")
  assert.equal(layout.height.basis, 80)
  assert.deepEqual(box, { x: 110, y: 50, width: 60, height: 40 })
})

test("paint order, ancestor clips, alpha and hidden states match the rendered tree", async (t) => {
  const p = await documentPage(
    t,
    '<main id="clip"><div id="front"></div><div id="back"></div></main>',
    "main{position:relative;width:100px;height:60px;overflow:hidden;opacity:.5;border:3px solid;border-radius:12px}div{position:absolute;top:30px;left:50px;width:200px;height:100px}#front{z-index:5;opacity:50%;background:red}#back{z-index:1;background:blue}",
  )
  const { paint } = p.inspect("#front")
  const back = p.inspect("#back")
  assert.ok(paint.order > back.paint.order)
  assert.equal(paint.path.at(-1), 1)
  assert.equal(back.paint.path.at(-1), 0)
  assert.equal(paint.zIndex, "5")
  assert.equal(paint.effectiveOpacity, 0.25)
  assert.equal(paint.opacity, 0.5)
  assert.deepEqual(paint.clips, [
    {
      element: "main#clip",
      x: true,
      y: true,
      rect: { x: 3, y: 3, width: 100, height: 60 },
      rounded: true,
    },
  ])
  assert.deepEqual(paint.clips[0], p.inspect("main").paint.childClip)
  assert.deepEqual(paint.visibleRect, { x: 53, y: 33, width: 50, height: 30 })
  assert.equal(p.hitTest(64, 48).id, "front")
  p.query("#front").style.visibility = "hidden"
  assert.equal(p.inspect("#front").paint.visibleRect, null)
  assert.equal(p.hitTest(64, 48).id, "back")
  p.query("main").style.opacity = "0"
  assert.equal(p.inspect("#back").paint.effectiveOpacity, 0)
  assert.equal(p.inspect("#back").paint.visibleRect, null)
})

test("inline inspection retains each wrapped fragment and its sliced content box", async (t) => {
  const p = await documentPage(
    t,
    "<main><a>one two three four</a></main>",
    "main{width:72px}a{padding:1px 4px;border:1px solid}",
  )
  const result = p.inspect("a")
  assert.equal(result.layout.formattingContext, "inline")
  assert.equal(result.layout.width, null)
  const rects = Array.from(p.query("a").getClientRects(), ({ x, y, width, height }) => ({
    x,
    y,
    width,
    height,
  }))
  assert.ok(rects.length > 1)
  assert.deepEqual(
    result.fragments.map((f) => f.clientRect),
    rects,
  )
  assert.deepEqual(result.box, p.boundingBox("a"))
  assert.equal(result.fragments[0].content.x, rects[0].x + 5)
  assert.equal(result.fragments.at(-1).content.x, rects.at(-1).x)
  assert.ok(result.fragments.at(-1).order > result.fragments[0].order)
})

test("elements without a box retain their computed style and a suppression reason", async (t) => {
  const p = await documentPage(
    t,
    "<main hidden><div></div></main><details><summary>Title</summary><p>Body</p></details><section><span>text</span></section>",
    "div{width:80px}section{display:contents}",
  )
  const hidden = p.inspect("div")
  assert.equal(hidden.style.width, "80px")
  assert.equal(hidden.box, null)
  assert.equal(hidden.paint.order, null)
  assert.deepEqual(hidden.fragments, [])
  assert.deepEqual(hidden.layout.suppressedBy, { element: "main", reason: "display:none" })
  assert.deepEqual(p.inspect("p").layout.suppressedBy, { element: "details", reason: "closed-details" })
  assert.equal(p.inspect("section").layout.suppressedBy.reason, "display:contents")
  p.query("main").hidden = false
  assert.equal(p.inspect("div").layout.width.used, 80)
})

test("intrinsic probes expose min/max clamps and table stretching preserves the original height", async (t) => {
  const p = await documentPage(
    t,
    "<span>Hi</span><div>Long words here</div><table><tr><td>Cell</td><td>Other</td></tr></table>",
    "span{display:inline-block;min-width:64px}div{width:max-content;max-width:70px}td+td{height:60px}",
  )
  const shrink = p.inspect("span").layout.width
  assert.equal(shrink.source, "shrink-to-fit")
  assert.equal(shrink.clampedBy, "min")
  assert.ok(shrink.beforeClamp < 64)
  const max = p.inspect("div").layout.width
  assert.equal(max.source, "max-content")
  assert.equal(max.clampedBy, "max")
  assert.ok(max.beforeClamp > 70)
  const cell = p.inspect("td")
  assert.equal(cell.layout.height.stretchedFrom, 22)
  assert.equal(cell.layout.height.used, cell.box.height)
  assert.equal(cell.box.height, 62)
})
