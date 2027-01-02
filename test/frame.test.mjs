import { test } from "node:test"
import { deepEqual, equal, ok, throws } from "node:assert/strict"
import { decode } from "fast-png"
import { Page } from "browser-typescript"

for (const renderer of ["native", "skia-typescript"]) {
  test(`${renderer} frames match PNG pixels, scroll, scaling and the animation clock`, async (t) => {
    const page = new Page({ viewport: { width: 60, height: 40 }, renderer, graphics: true })
    t.after(() => page.close())
    await page.setContent(`<!doctype html><style>
      body{margin:0;height:100px}
      div{position:sticky;top:2px;width:10px;height:7px;background:red}
      p{margin:0;width:8px;height:48px;background:blue;animation:slide 1s linear both}
      @keyframes slide{from{transform:translateX(10px)}to{transform:translateX(40px)}}
    </style><div></div><p></p>`)
    page.scrollTo(0, 20)
    const options = { time: 500, scale: 1.5, background: "transparent" }
    const frame = page.captureFrame(options)
    equal(page.currentTime, 500)
    deepEqual([frame.width, frame.height], [90, 60])
    ok(frame.data instanceof Uint8ClampedArray)
    const pixel = (x, y) => Array.from(frame.data.subarray(4 * (y * 90 + x), 4 * (y * 90 + x) + 4))
    deepEqual(pixel(4, 6), [255, 0, 0, 255])
    deepEqual(pixel(42, 14), [0, 0, 255, 255])
    deepEqual(pixel(84, 3), [0, 0, 0, 0])
    const png = page.screenshot(options)
    ok(Buffer.from(frame.data).equals(decode(png).data))
    const all = page.captureFrame({ ...options, fullPage: true })
    deepEqual([all.width, all.height], [90, 150])
    deepEqual(page.scrollPosition, { x: 0, y: 20 })
    ok(Buffer.from(all.data).equals(decode(page.screenshot({ ...options, fullPage: true })).data))
    // A caller can transfer a frame to a worker while the page stays active.
    structuredClone(frame.data, { transfer: [frame.data.buffer] })
    equal(frame.data.byteLength, 0)
    ok(Buffer.from(page.captureFrame(options).data).equals(decode(png).data))
    throws(() => page.captureFrame({ scale: 0 }), RangeError)
    throws(() => page.captureFrame({ scale: 1e6 }), RangeError)
    throws(() => page.captureFrame({ renderer: "unknown" }), TypeError)
  })
}

test("fresh raw frames see canvas changes while the PNG stays caller-owned", async (t) => {
  const page = new Page({ viewport: { width: 16, height: 16 }, canvas: true })
  t.after(() => page.close())
  await page.setContent(
    '<!doctype html><body style="margin:0"><canvas style="display:block" width="16" height="16"></canvas>',
  )
  const ctx = page.query("canvas").getContext("2d")
  ctx.fillStyle = "red"
  ctx.fillRect(0, 0, 16, 16)
  const png = page.screenshot()
  const red = page.captureFrame()
  ctx.fillStyle = "blue"
  ctx.fillRect(0, 0, 16, 16)
  const blue = page.captureFrame({ renderer: "skia-typescript" })
  deepEqual([...blue.data.slice(0, 4)], [0, 0, 255, 255])
  deepEqual([...red.data.slice(0, 4)], [255, 0, 0, 255])
  ok(Buffer.from(red.data).equals(decode(png).data))
  ok(Buffer.from(blue.data).equals(decode(page.screenshot()).data))
})
