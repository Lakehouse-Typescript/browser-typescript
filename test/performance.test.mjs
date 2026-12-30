import assert from "node:assert/strict"
import { test } from "node:test"
import { createCanvas } from "@napi-rs/canvas"
import { Page } from "browser-typescript"
import { measure } from "../dist/paint-text.js"

test("CSS list markers skip repeated sibling scans and preserve mixed list numbering", async (t) => {
  const page = new Page()
  t.after(() => page.close())
  await page.setContent(`<!doctype html><style>
    div { display:list-item; list-style-type:square }
    .number { list-style-type:decimal }
    .dot { list-style-type:disc }
  </style><ol reversed start="9">
    <div>Square</div><li class="dot" value="11">Dot</li>
    <div class="number">Row</div><li>End</li>
  </ol>`)
  const list = page.query("ol")
  const children = list.children
  let scans = 0
  Object.defineProperty(list, "children", {
    get() {
      scans++
      return children
    },
  })
  assert.equal(page.text(list), "▪ Square\n• Dot\n1. Row\n10. End")
  assert.ok(scans <= 1, `scanned the same list ${scans} times`)
  children[1].value = 4
  assert.equal(page.text(list), "▪ Square\n• Dot\n1. Row\n3. End")
})

test("numeric and mixed label widths match the native ruler across all bundled faces and spacing modes", () => {
  const ctx = createCanvas(1, 1).getContext("2d")
  ctx.lang = "en"
  for (const [family, alias] of [
    ["Arial", "Sans"],
    ["Georgia", "Serif"],
    ["Courier", "Mono"],
  ]) {
    for (const italic of [false, true])
      for (const bold of [false, true]) {
        for (const [px, spacing, direction] of [
          [17, 0, "ltr"],
          [128, 0, "ltr"],
          [12.5, 0, "ltr"],
          [14, 1, "ltr"],
          [16, 0, "rtl"],
        ]) {
          const style = {
            "font-family": family,
            "font-size": px + "px",
            "font-weight": bold ? "700" : "400",
            "font-style": italic ? "italic" : "normal",
            "font-kerning": "auto",
            "letter-spacing": spacing + "px",
            direction,
          }
          measure("0", style)
          ctx.direction = direction
          ctx.font = (italic ? "italic " : "") + (bold ? "bold " : "") + px + "px BrowserType" + alias
          ctx.letterSpacing = spacing + "px"
          ctx.wordSpacing = "0px"
          ctx.fontKerning = "auto"
          for (let i = 0; i < 96; i++) {
            const label =
              ["11", "-11.1%", "+1,11", "11:11/", "1111111111", "TR-VA", "AVATAR", "TA.Y", "W".repeat(29)][
                i % 9
              ] +
              (i + 100)
            assert.equal(measure(label, style), ctx.measureText(label).width, ctx.font + " " + label)
          }
        }
      }
  }
})

test("long label streams, style changes and viewport reflow preserve text geometry", async (t) => {
  const page = new Page({ viewport: { width: 320, height: 82 } })
  t.after(() => page.close())
  await page.setContent(
    "<style>body{font:16px/20px Arial;margin:0}</style>" +
      Array.from({ length: 4400 }, (_, i) => "<div>Label " + (1000 + i) + "</div>").join(""),
  )
  const first = page.find("1000")[0]
  assert.equal(page.find("5399")[0].y, 4399 * 20)
  page.resize({ width: 200, height: 82 })
  assert.deepEqual(page.find("1000")[0], first)
  page.query("div").style.fontSize = "24px"
  assert.ok(page.find("1000")[0].width > first.width)
  page.query("div").textContent = "New value"
  assert.deepEqual(page.find("1000"), [])
})

test("mutable find results remain independent across reads, fixed offsets and DOM changes", async (t) => {
  const page = new Page({ viewport: { width: 180, height: 80 } })
  t.after(() => page.close())
  await page.setContent(
    "<style>body{height:600px;margin:0}header{position:fixed;top:7px;left:20px}</style><header>Look here</header><div>Look here</div>",
  )
  const hits = page.find("Look here")
  const expected = hits.map((hit) => ({ ...hit }))
  hits[0].x = -700
  hits.pop()
  assert.deepEqual(page.find("Look here"), expected)
  const repeated = page.find("Look here")
  repeated[0].text = "changed"
  assert.deepEqual(page.find("Look here"), expected)
  page.scrollTo(0, 100)
  const scrolled = page.find("Look here")
  assert.equal(scrolled.find((m) => m.element.localName === "header").y, 107)
  assert.equal(scrolled.find((m) => m.element.localName === "div").y, 0)
  page.query("header").remove()
  assert.equal(page.find("Look here").length, 1)
})

test("captures isolate callers and respect scroll, full page, scale, background and edits", async (t) => {
  const page = new Page({ viewport: { width: 180, height: 85 } })
  t.after(() => page.close())
  await page.setContent(
    '<style>body{height:600px;margin:0}main{height:35px;background:#223344}</style><main>One</main><input value="start">',
  )
  const png = page.screenshot()
  const saved = Buffer.from(png)
  png.fill(0)
  const repeat = page.screenshot()
  assert.deepEqual(repeat, saved)
  repeat.fill(0)
  assert.deepEqual(page.screenshot(), saved)
  assert.throws(() => page.screenshot({ scale: 0 }), RangeError)
  assert.notDeepEqual(page.screenshot({ background: "yellow" }), saved)
  assert.equal(Buffer.from(page.screenshot({ scale: 2 })).readUInt32BE(16), 360)
  const full = page.screenshot({ fullPage: true })
  assert.equal(Buffer.from(full).readUInt32BE(20), 600)
  page.scrollTo(0, 95)
  assert.notDeepEqual(page.screenshot(), saved)
  assert.deepEqual(page.screenshot({ fullPage: true }), full)
  page.scrollTo(0, 0)
  assert.deepEqual(page.screenshot(), saved)
  page.fill("input", "different")
  const changed = page.screenshot()
  assert.notDeepEqual(changed, saved)
  page.query("main").style.background = "red"
  assert.notDeepEqual(page.screenshot(), changed)
})
