import { test } from "node:test"
import { deepEqual, equal, notEqual, ok } from "node:assert/strict"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "browser-typescript"

async function inlinePage(t, body, css = "") {
  const page = new Page({ viewport: { width: 400, height: 200 } })
  t.after(() => page.close())
  await page.setContent(`<!doctype html><style>
    body { margin: 0; font: 16px/40px Arial }
    a { padding: 4px 10px; border: 2px solid red; margin: 3px 5px; background: #ff0 }
    span { padding: 2px 3px; border: 1px solid blue; background: #0ff }
    ${css}
    </style><main>${body}</main>`)
  return page
}

function close(actual, expected) {
  ok(Math.abs(actual - expected) < 0.05, `Expected ${actual} to be within 0.05 of ${expected}`)
}

async function pixels(page) {
  const image = await loadImage(page.screenshot())
  const context = createCanvas(image.width, image.height).getContext("2d")
  context.drawImage(image, 0, 0)
  return (x, y) => Array.from(context.getImageData(x, y, 1, 1).data)
}

test("padding and borders contribute to inline link rectangles, background and click targets", async (t) => {
  const p = await inlinePage(t, '<a href="#here">left <span>middle</span> right</a>')
  const a = p.query("a"),
    span = p.query("span")
  const outer = p.boundingBox(a),
    inner = p.boundingBox(span)
  equal(outer.x, 5)
  equal(outer.y, 5)
  close(outer.width, 140.515625)
  equal(outer.height, 29)
  close(inner.x, 42.796875)
  close(inner.width, 55.140625)
  equal(inner.height, 23)
  equal(inner.y, 8)
  equal(p.boundingBox("main").height, 40)
  equal(p.hitTest(9, 8), a)
  equal(p.hitTest(45, 10), span)
  notEqual(p.hitTest(3, 16), a)
  notEqual(p.hitTest(20, 2), a)
  notEqual(p.hitTest(20, 37), a)
  const pixel = await pixels(p)
  deepEqual(pixel(5, 16), [255, 0, 0, 255])
  deepEqual(pixel(12, 16), [255, 255, 0, 255])
  deepEqual(pixel(45, 12), [0, 255, 255, 255])
  deepEqual(pixel(146, 14), [255, 255, 255, 255])
  equal(p.text("a"), "left middle right")
})

test("only the first and last line fragments carry the respective inline side decorations", async (t) => {
  const p = await inlinePage(t, '<a href="#">one <span>two three</span></a>', "main { width:72px }")
  const a = p.query("a")
  const lines = a.getClientRects()
  equal(lines.length, 3)
  close(lines[0].width, 38.703125)
  close(lines[1].width, 28.90625)
  close(lines[2].width, 52.46875)
  deepEqual(
    Array.from(lines, (r) => [r.x, r.y, r.height]),
    [
      [5, 5, 29],
      [0, 45, 29],
      [0, 85, 29],
    ],
  )
  const inner = p.query("span").getClientRects()
  equal(inner.length, 2)
  close(inner[0].width, 28.90625)
  close(inner[1].width, 40.46875)
  equal(p.hitTest(50, 99), a)
  notEqual(p.hitTest(50, 15), a)
  const pixel = await pixels(p)
  deepEqual(pixel(42, 9), [255, 255, 0, 255])
  deepEqual(pixel(0, 46), [255, 0, 0, 255])
  deepEqual(pixel(49, 95), [255, 255, 0, 255])
  deepEqual(pixel(51, 95), [255, 0, 0, 255])
  equal(p.text("a"), "one\ntwo\nthree")
})

test("end padding participates in line breaking, and forced breaks use the same edge rules", async (t) => {
  const p = await inlinePage(t, "<a>one two</a>", "main { width: 80px }")
  const a = p.query("a")
  equal(a.getClientRects().length, 2)
  const before = Array.from(a.getClientRects(), (r) => [r.x, r.y, r.width, r.height])
  p.query("main").style.width = "250px"
  equal(a.getClientRects().length, 1)
  a.innerHTML = "one<br>two"
  deepEqual(
    Array.from(a.getClientRects(), (r) => [r.x, r.y, r.width, r.height]),
    before,
  )
  equal(p.boundingBox("main").height, 80)
  a.style.paddingTop = "30px"
  equal(p.boundingBox("main").height, 80)
})

test("empty decorated inlines and inline-block margins reserve their horizontal space", async (t) => {
  const p = await inlinePage(
    t,
    "<a></a><span>X</span><br><a><i></i></a>",
    "i{ display:inline-block; width:26px; height:8px; margin:0 4px }",
  )
  deepEqual(p.boundingBox("a"), { x: 5, y: 5, width: 24, height: 29 })
  equal(p.boundingBox("span").x, 34)
  equal(p.boundingBox("a:last-child").width, 58)
  equal(p.boundingBox("i").x, 21)
  equal(p.hitTest(18, 15), p.query("a"))
})

test("collapsed separators and centered alignment include inline margins", async (t) => {
  const p = await inlinePage(t, "  Start    <a>  A   B  </a>  End   ", "main { text-align:center }")
  equal(p.text(), "Start A B End")
  const [start] = p.find("Start"),
    [end] = p.find("End")
  close(start.x, 400 - end.x - end.width)
  p.query("a").style.cssText = "padding-inline: 5%; margin-inline: 10px"
  close(p.boundingBox("a").width, p.find("A B")[0].width + 44)
  equal(p.text(), "Start A B End")
})
