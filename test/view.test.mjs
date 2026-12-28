import { test } from "node:test"
import assert from "node:assert/strict"
import { Browser, Page } from "browser-typescript"
import { measure } from "../dist/paint-text.js"

function fresh(t, options = {}) {
  const page = new Page({ viewport: { width: 320, height: 160 }, ...options })
  t.after(() => page.close())
  return page
}

test("the initial blank tab supports history, live base URLs and replacement by the first load", async (t) => {
  const page = fresh(t, {
    fetch: (url) => new Response("<p>" + url.href + "</p>", { headers: { "Content-Type": "text/html" } }),
  })
  assert.equal(page.url, "about:blank")
  assert.equal(page.status, 200)
  assert.deepEqual(page.history, ["about:blank"])
  assert.equal(page.back(), null)
  assert.equal(page.forward(), null)
  assert.equal(page.title, "")
  page.document.head.innerHTML = '<base href="https://example.test/folder/">'
  page.document.body.textContent = "Ready"
  assert.equal(page.text(), "Ready")
  await page.goto("guide")
  assert.equal(page.text(), "https://example.test/folder/guide")
  assert.deepEqual(page.history, [page.url])
  assert.equal(page.back(), null)
})

test("unvisited tabs close cleanly and failed first navigation keeps a usable document", async (t) => {
  const browser = new Browser({
    fetch: async () => {
      throw new Error("offline")
    },
  })
  t.after(() => browser.close())
  const blank = browser.newPage(),
    page = browser.newPage()
  blank.close()
  assert.deepEqual(blank.history, [])
  assert.throws(() => blank.document, /closed/)
  assert.throws(() => blank.url, /closed/)
  assert.throws(() => blank.back(), /closed/)
  await assert.rejects(page.goto("https://example.test/"), /offline/)
  assert.deepEqual(page.history, ["about:blank"])
  assert.equal(page.document.URL, "about:blank")
  await page.setContent("<p>New page</p>")
  assert.equal(page.text(), "New page")
  assert.deepEqual(browser.pages, [page])
})

test("scoped text follows DOM ancestry across fragments, hidden nodes, reflows and out-of-flow content", async (t) => {
  const page = fresh(t)
  await page.setContent(
    "<style>main {width:85px} .wrapper{display:contents} .pin{position:absolute;top:120px}</style><main>Before <span class=wrapper>north <em>two words on multiple lines</em> south <span class=pin>pin</span></span></main><p>Other</p><p hidden>Hidden</p>",
  )
  const wrapper = page.query(".wrapper")
  const words = (el) => page.text(el).replace(/\s+/g, " ")
  assert.equal(words(wrapper), "north two words on multiple lines south pin")
  assert.equal(words("em"), "two words on multiple lines")
  assert.equal(words("[hidden]"), "")
  assert.equal(page.find("two words on multiple lines")[0].element, page.query("em"))
  page.query("em").textContent = "today"
  assert.equal(words(wrapper), "north today south pin")
  page.query("main").style.width = "260px"
  assert.equal(page.text("em"), "today")
  assert.deepEqual(page.find("multiple"), [])
  page.query("p").append(wrapper)
  assert.equal(words("main"), "Before")
  assert.equal(words(wrapper), "north today south pin")
})

test("dense matches retain native kerning, letter spacing, fractional sizes and grapheme widths", async (t) => {
  const page = fresh(t)
  const cases = [
    ["font:16px Arial", "ToAVAVA. office VA. ", "V"],
    ["font:bold italic 18px serif", "TEST word. TeST again ", "test"],
    ["font:14px monospace", "a".repeat(12), "aa"],
    ["font:15.33px serif;letter-spacing:.75px;word-spacing:1px", "To AV words ", "AV"],
    ["font:16px Arial", "e\u0301 界 🙂 café ", "café"],
  ]
  for (const [css, part, term] of cases) {
    const text = part.repeat(Math.ceil(180 / part.length)).trimEnd()
    await page.setContent('<p style="white-space:pre;' + css + '">' + text + "</p>")
    const { x } = page.boundingBox("p"),
      style = page.style("p")
    const expected = Array.from(text.matchAll(new RegExp(term, "giu")), (m) => {
      const left = measure(text.slice(0, m.index), style)
      return [m[0], x + left, measure(text.slice(0, m.index + m[0].length), style) - left]
    })
    assert.deepEqual(
      page.find(term).map((m) => [m.text, m.x, m.width]),
      expected,
      css,
    )
  }
})

test("large paint-order groups preserve overflow, fixed descendants, clipping, stacking and scroll", async (t) => {
  const page = fresh(t)
  await page.setContent(
    "<style>body{margin:0}article{height:20px}aside{position:absolute;top:4px;left:140px;width:30px;height:20px}i{position:fixed;top:40px;left:20px;width:20px;height:10px}</style>" +
      Array.from(
        { length: 120 },
        (_, i) =>
          '<article id="row' + i + '">' + i + (i === 61 ? "<aside></aside><i></i>" : "") + "</article>",
      ).join(""),
  )
  assert.equal(page.hitTest(35, 3).id, "row0")
  assert.equal(page.hitTest(25, 45), page.query("i"))
  // A positioned sibling paints above the preceding rows.
  page.query("#row61").style.cssText = "position:relative;z-index:1"
  page.query("aside").style.top = "-1216px"
  assert.equal(page.hitTest(142, 7), page.query("aside"))
  page.query("#row61").style.overflow = "hidden"
  assert.equal(page.hitTest(142, 7).id, "row0")
  page.query("#row61").style.overflow = "visible"
  page.scrollTo(0, 1480)
  assert.equal(page.hitTest(25, 45), page.query("i"))
  assert.equal(page.hitTest(130, 10).id, "row74")
  page.query("#row74").style.height = "0px"
  assert.equal(page.hitTest(130, 10).id, "row75")
  assert.equal(page.hitTest(-1, 10), null)
  assert.equal(page.hitTest(320, 10), null)
})

test("shared styles resolve relative edges for each containing block and viewport", async (t) => {
  const page = fresh(t)
  await page.setContent(
    "<style>body{margin:0}section{display:grid;grid-template-columns:2fr 1fr}p{margin:0 10%;padding:1vh 5vw}</style><section><div><p>North</p></div><div><p>South</p></div></section>",
  )
  for (const viewport of [
    { width: 300, height: 200 },
    { width: 600, height: 400 },
  ]) {
    page.resize(viewport)
    for (const p of page.queryAll("p")) {
      const parent = page.boundingBox(p.parentElement)
      const box = page.boundingBox(p)
      assert.ok(Math.abs(box.x - parent.x - parent.width / 10) < 0.001)
      assert.ok(Math.abs(box.width - parent.width * 0.8) < 0.001)
      const match = page.find(p.textContent)[0]
      assert.ok(Math.abs(match.x - box.x - viewport.width * 0.05) < 0.001)
      assert.ok(Math.abs(match.y - box.y - viewport.height * 0.01) < 0.001)
    }
  }
})
