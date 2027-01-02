import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { Page, type PDFOptions, type TextLayoutOptions } from "browser-typescript"
import { createCanvas } from "browser-typescript/canvas"
import { PDFDocument } from "browser-typescript/pdf"
import { Surface } from "browser-typescript/skia"
import { TextLayout } from "browser-typescript/text-layout"

const data = await readFile(
  new URL("./node_modules/browser-typescript/fonts/LiberationSans-Regular.ttf", import.meta.url),
)
const layout = new TextLayout([{ id: "atlas", data }])
const surface = new Surface(128, 48)
surface.getCanvas().drawShapedText(layout, layout.shape("Atlas", { fontSize: 24 }), 8, 32, { color: "green" })
const stamp = createCanvas(128, 48)
const pen = stamp.getContext("2d")
pen.fillStyle = "#136b5c"
pen.fillRect(0, 0, 128, 48)

const report = new PDFDocument()
report.addPage().drawImage(surface.encodeToBytes(), 8, 8, 128, 48)
assert.equal(
  Buffer.from(await report.save())
    .subarray(0, 5)
    .toString(),
  "%PDF-",
)
const textLayout: TextLayoutOptions = { fonts: [{ family: "Atlas", data }] }
const options: PDFOptions = { format: "A4", margin: 16 }
const page = new Page({
  canvas: true,
  textLayout,
  renderer: "skia-typescript",
  viewport: { width: 200, height: 120 },
})
try {
  await page.setContent('<p style="font-family: Atlas">Atlas</p><canvas width="128" height="48"></canvas>')
  const canvas = page.document.querySelector("canvas")!
  const ctx = canvas.getContext("2d")!
  ctx.putImageData(new page.document.defaultView!.ImageData(stamp.readPixels(), 128, 48), 0, 0)
  assert.equal(canvas.toDataURL(), stamp.toDataURL())
  assert.equal(page.find("Atlas").length, 1)
  assert.equal(Buffer.from(page.screenshot()).readUInt32BE(16), 200)
  assert.equal(
    Buffer.from(await page.pdf(options))
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  )
} finally {
  page.close()
}
