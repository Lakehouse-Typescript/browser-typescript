import { test } from "node:test"
import assert from "node:assert/strict"
import { Page } from "browser-typescript"

async function page(t, body, css = "") {
  const p = new Page({ viewport: { width: 400, height: 200 } })
  t.after(() => p.close())
  await p.setContent("<!doctype html><style>body{margin:0;font:16px/20px Arial}" + css + "</style>" + body)
  return p
}

test("reflow uses live DOM text, classes, inline declarations and viewport media queries", async (t) => {
  const p = await page(
    t,
    "<main>Test</main>",
    "main{width:50%}.wide{width:75%}@media(width <= 320px){main.wide{width:100%}}",
  )
  const el = p.query("main")
  assert.equal(el.offsetWidth, 200)
  el.className = "wide"
  assert.equal(p.boundingBox(el).width, 300)
  el.style.padding = "8px"
  el.innerHTML = "Test<br>again"
  assert.equal(el.offsetHeight, 56)
  el.style.boxSizing = "border-box"
  const win = p.document.defaultView
  const media = win.matchMedia("(max-width: 320px)")
  const changes = []
  media.addEventListener("change", (event) => changes.push(event.matches))
  p.resize({ width: 320, height: 240 })
  assert.equal(win.innerWidth, 320)
  assert.equal(media.matches, true)
  assert.equal(el.getBoundingClientRect().width, 320)
  p.resize({ width: 300, height: 240 })
  p.resize({ width: 400, height: 240 })
  assert.deepEqual(changes, [true, false])
  assert.equal(p.text(), "Test\nagain")
  el.hidden = true
  assert.equal(p.boundingBox(el), null)
  assert.equal(p.text(), "")
})

test("nested margins, percentage widths, min/max, border box and auto margins", async (t) => {
  const p = await page(
    t,
    "<main><div></div><p></p></main>",
    "main{margin:10px auto;width:75%;max-width:280px}div{margin:14px auto 20px;width:50%;height:20px;padding:4px;border:2px solid}p{margin:12px 0 8px;box-sizing:border-box;width:50%;height:30px;padding:10px}",
  )
  assert.deepEqual(p.boundingBox("div"), { x: 124, y: 14, width: 152, height: 32 })
  assert.deepEqual(p.boundingBox("p"), { x: 60, y: 66, width: 140, height: 30 })
  assert.deepEqual(p.boundingBox("main"), { x: 60, y: 14, width: 280, height: 82 })
})

test("nested positioning resolves relative percentages against the parent and absolute offsets against the nearest containing block", async (t) => {
  const p = await page(
    t,
    "<main><section><div></div><span></span></section></main>",
    "main{position:relative;padding:20px;height:100px;border:2px solid}section{width:100px}div{position:relative;left:50%;width:30px;height:20px}span{position:absolute;inset:10px 20px 30px 40px}",
  )
  assert.deepEqual(p.boundingBox("div"), { x: 72, y: 22, width: 30, height: 20 })
  assert.deepEqual(p.boundingBox("span"), { x: 42, y: 12, width: 336, height: 100 })
})

test("fixed boxes and text, z-index, pointer events, clipping and scroll coordinates agree", async (t) => {
  const p = await page(
    t,
    "<main><div></div></main><strong>Fixed</strong><aside></aside><section></section>",
    "main{width:40px;height:40px;overflow:hidden}div{width:1000px;height:700px}strong,aside{position:fixed;top:10px;left:10px;width:100px;height:25px}strong{z-index:2}aside{z-index:3;pointer-events:none}section{height:600px}",
  )
  assert.equal(p.hitTest(30, 36).localName, "div")
  assert.notEqual(p.hitTest(42, 36).localName, "div")
  assert.deepEqual(p.documentSize, { width: 400, height: 640 })
  p.scrollTo(100, 300)
  assert.equal(p.document.elementFromPoint(14, 14), p.query("strong"))
  assert.equal(p.boundingBox("strong").y, 310)
  assert.equal(p.find("Fixed")[0].y, 310)
  assert.equal(p.query("strong").getBoundingClientRect().y, 10)
  assert.equal(p.document.defaultView.scrollX, 0)
  p.query("section").remove()
  assert.equal(p.scrollPosition.y, 0)
})

test("horizontal and vertical scrolling brings distant targets into view", async (t) => {
  const p = await page(
    t,
    "<div></div>",
    "div{position:absolute;left:800px;top:600px;width:100px;height:100px}",
  )
  assert.equal(p.scrollIntoView("div"), true)
  assert.deepEqual(p.scrollPosition, { x: 500, y: 500 })
  assert.equal(p.hitTest(390, 190), p.query("div"))
})

test("flex growth, shrinking, alignment, direction, automatic margins and order", async (t) => {
  const p = await page(
    t,
    "<main><div></div><div></div><div></div></main>",
    "main{display:flex;height:100px;align-items:center;gap:10px}div{height:20px;flex:1}div:nth-child(2){flex:2}div:last-child{order:-1}",
  )
  assert.deepEqual(p.boundingBox("div:last-child"), { x: 0, y: 40, width: 95, height: 20 })
  assert.deepEqual(p.boundingBox("div:nth-child(2)"), { x: 210, y: 40, width: 190, height: 20 })
  const style = p.query("main").style
  style.flexDirection = "column-reverse"
  assert.deepEqual(p.boundingBox("div:last-child"), { x: 200, y: 80, width: 0, height: 20 })
  style.alignItems = "stretch"
  assert.deepEqual(p.boundingBox("div:last-child"), { x: 0, y: 80, width: 400, height: 20 })
  style.flexDirection = "row"
  for (const item of p.queryAll("div")) item.style.cssText = "flex:0 1 200px;min-width:0"
  p.query("div:last-child").style.minWidth = "160px"
  assert.equal(p.boundingBox("div").width, 110)
  style.width = "800px"
  p.query("div").style.marginLeft = "auto"
  assert.equal(p.boundingBox("div").x, 390)
})

test("flex text becomes a separate item and wrapped rows preserve gaps", async (t) => {
  const p = await page(
    t,
    "<main>Hello <span>one</span> two <b>three</b></main>",
    "main{display:flex;flex-wrap:wrap;gap:8px 10px}span,b{width:200px;height:32px}",
  )
  assert.ok(p.boundingBox("span").x > 40)
  assert.equal(p.boundingBox("b").y, 40)
  assert.equal(p.boundingBox("main").height, 72)
  assert.equal(p.hitTest(4, 6), p.query("main"))
  assert.equal(p.queryAll("main > *").length, 2)
})

test("grid items use their own grid areas for percentages, spans and explicit rows", async (t) => {
  const p = await page(
    t,
    "<main><div></div><div></div><span></span></main>",
    "main{display:grid;gap:10px;grid-template-columns:1fr 2fr;grid-template-rows:40px 60px}div{width:100%}div+div{width:50%}span{grid-row:2;grid-column:2;height:50%}",
  )
  assert.deepEqual(p.boundingBox("div"), { x: 0, y: 0, width: 130, height: 40 })
  assert.deepEqual(p.boundingBox("div+div"), { x: 140, y: 0, width: 130, height: 40 })
  assert.deepEqual(p.boundingBox("span"), { x: 140, y: 50, width: 260, height: 30 })
  p.query("span").style.cssText = "grid-column:2;grid-row:1 / 3"
  assert.ok(Math.abs(p.boundingBox("span").height - 55) < 1e-6)
  p.query("span").style.height = "auto"
  assert.deepEqual(p.boundingBox("span"), { x: 140, y: 0, width: 260, height: 110 })
  assert.equal(p.boundingBox("div+div").y, 50)
})

test("grid auto-fit and repeat recalculate on resize", async (t) => {
  const p = await page(
    t,
    "<main><div></div><div></div><div></div></main>",
    "main{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px}div{height:40px}",
  )
  assert.equal(p.boundingBox("main").height, 40)
  p.resize({ width: 300, height: 100 })
  assert.deepEqual(p.boundingBox("div:last-child"), { x: 0, y: 50, width: 145, height: 40 })
})

test("find returns each literal match, including across styled spans and wrapped lines", async (t) => {
  const p = await page(
    t,
    "<main>Welcome <em>back</em> to the world</main><section>Test test TEST (a+b) $5</section><p hidden>test</p>",
    "main{width:90px}",
  )
  assert.equal(p.find("welcome back")[0].element, p.query("main"))
  assert.equal(p.find("the world").length, 1)
  assert.equal(p.find("test").length, 3)
  assert.equal(p.find("(a+b)")[0].text, "(a+b)")
  assert.equal(p.find("$5").length, 1)
  assert.deepEqual(p.find(" "), [])
  assert.ok(p.find("test")[2].x > p.find("test")[0].x)
})

test("preformatted lines and word wrapping keep grapheme clusters together", async (t) => {
  const p = await page(
    t,
    "<pre>a  b\nc</pre><span>onetwo three four</span><div>e\u0301e\u0301</div>",
    "body{width:70px}div{word-break:break-all;width:10px}",
  )
  assert.equal(p.text("pre"), "a  b\nc")
  const rects = p.query("span").getClientRects()
  assert.ok(rects.length >= 2)
  assert.deepEqual(rects.item(0), rects[0])
  assert.equal(p.text("div"), "e\u0301\ne\u0301")
})

test("tables size columns from all rows, hide groups and display captions and list ordinals", async (t) => {
  const p = await page(
    t,
    "<table><caption>Places</caption><tbody hidden><tr><td>Hidden</td></tr></tbody><tbody><tr><td>Iceberg</td><td>Catalog</td></tr><tr><td colspan=2>Map</td></tr></tbody></table><ol reversed><li>Apples<li value=7>Pears<li>Melons</ol>",
  )
  const cells = p.queryAll("tbody:last-child td").map((el) => p.boundingBox(el))
  assert.ok(cells[0].width > 50)
  assert.ok(cells[1].x > cells[0].x + cells[0].width)
  assert.equal(cells[2].width, cells[0].width + cells[1].width + 2)
  assert.match(p.text("table"), /^Places\nIceberg Catalog\nMap/)
  assert.equal(p.text("ol"), "3. Apples\n7. Pears\n6. Melons")
})

test("hit testing follows rounded clips, border insets and exact click coordinates", async (t) => {
  const p = await page(
    t,
    "<main><div></div></main>",
    "main{width:80px;height:80px;border:10px solid;border-radius:50%;overflow:hidden}div{margin:-10px;width:100px;height:100px}",
  )
  assert.notEqual(p.hitTest(2, 2), p.query("div"))
  assert.notEqual(p.hitTest(2, 2), p.query("main"))
  assert.equal(p.hitTest(50, 5), p.query("main"))
  assert.equal(p.hitTest(48, 14), p.query("div"))
  const coords = []
  p.query("div").addEventListener("click", (event) => coords.push(event.clientX, event.clientY))
  await p.clickAt(48, 14)
  assert.deepEqual(coords, [48, 14])
})

test("indentation between flex children has zero intrinsic width", async (t) => {
  const p = await page(
    t,
    "<main>\n  <span></span>\n  <span></span>\n</main>",
    "main{display:inline-flex;gap:16px}span{width:38px;height:24px}",
  )
  assert.equal(p.boundingBox("main").width, 92)
})

test("an empty grid reserves explicit rows and gaps before its first item appears", async (t) => {
  const p = await page(
    t,
    "<section></section><footer>End</footer>",
    "section{display:grid;grid-template-rows:40px 60px;gap:12px}",
  )
  assert.equal(p.boundingBox("footer").y, 112)
  p.query("section").innerHTML = "<div>First</div>"
  assert.equal(p.boundingBox("footer").y, 112)
})

test("a positioned nowrap label expands past its anchor and keeps its text centered", async (t) => {
  const p = await page(
    t,
    "<main><span>Harder Kulm</span></main><aside>Harder Kulm</aside>",
    "main{position:relative;width:42px;margin-left:100px}span,aside{white-space:nowrap;padding:0 5px}span{position:absolute;left:50%;transform:translateX(-50%)}aside{width:max-content}",
  )
  const label = p.boundingBox("span")
  assert.ok(label.width > 42)
  assert.equal(label.width, p.boundingBox("aside").width)
  assert.equal(label.x + label.width / 2, 121)
})
test("absolute shrink-to-fit respects one inset, natural minimums and explicit widths", async (t) => {
  const p = await page(
    t,
    '<main><div id="left">Alpha beta gamma delta</div><div id="right">Alpha beta gamma delta</div><div id="long">Wayfinding</div><div id="reference">Wayfinding</div><div id="explicit">Alpha beta gamma delta</div></main>',
    "main{position:relative;width:200px}div{position:absolute;padding:0 5px;margin:0 2px}#left{left:50%}#right{right:100px}#long{right:190px}#reference{width:max-content}#explicit{left:50%;width:60%}",
  )
  assert.equal(p.boundingBox("#left").width, 96)
  assert.equal(p.boundingBox("#right").width, 96)
  assert.equal(p.boundingBox("#long").width, p.boundingBox("#reference").width)
  assert.equal(p.boundingBox("#explicit").width, 130)
})

test("a small icon contributes its displayed size to an auto-sized flex toolbar button", async (t) => {
  const p = await page(
    t,
    '<main><button><canvas width="24" height="24"></canvas><b>Filters</b></button></main>',
    "main,button{display:flex;gap:9px}button{padding:0;border:0;white-space:nowrap}canvas{width:18px;height:18px}",
  )
  const label = p.boundingBox("b").width
  assert.equal(p.boundingBox("button").width, 18 + 9 + label)
  p.query("canvas").style.width = "30px"
  assert.equal(p.boundingBox("button").width, 30 + 9 + label)
})
