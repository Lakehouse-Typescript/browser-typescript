import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { Page, type BrowserOptions } from "browser-typescript"
import { columnGeometry } from "browser-typescript/css-fragmentation"
import { parseFilter } from "browser-typescript/filter-effects"
import { FontCatalog, parseFontFaces } from "browser-typescript/font-loading"
import { Image } from "browser-typescript/skia"
import { TextLayout } from "browser-typescript/text-layout"

const bytes = await readFile(
  new URL(
    "./node_modules/browser-typescript/examples/font-loading/LiberationMono-Regular.woff2",
    import.meta.url,
  ),
)
const fontCSS = `@font-face{font-family:Atlas;src:url(data:font/woff2;base64,${bytes.toString("base64")}) format("woff2")}`
const fonts = new FontCatalog(parseFontFaces(fontCSS), {
  fetch: async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer()),
})
const [face] = await fonts.load("16px Atlas", "Echo")
assert.equal(face.font?.format, "woff2")
const layout = new TextLayout([{ id: "Atlas", data: face.font!.data }])
const width = layout.measure("Echo", { fontSize: 16 })
const columns = columnGeometry({ width: 320, count: 2, gap: 20 })
const cyan = parseFilter("invert(1)").apply({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) })
assert.deepEqual([...cyan.data], [0, 255, 255, 255])
const html = `<!doctype html><style>
${fontCSS}body,p{margin:0;font:16px/20px Atlas,sans-serif}
main{columns:2;column-gap:20px}
aside{width:40px;height:20px;background:red;filter:invert(1)}
</style><main><p>Alpha<br>Bravo<br><span id="echo">Echo</span><br>Delta</p></main><aside></aside>`
await writeFile("advanced.html", html)
const options: BrowserOptions = {
  advancedRendering: true,
  renderer: "skia-typescript",
  viewport: { width: 320, height: 100 },
}
const page = new Page(options)
try {
  await page.setContent(html)
  assert.deepEqual(page.errors, [])
  const set = await page.document.fonts.ready
  assert.equal(set.size, 1)
  assert.equal((await set.load("16px Atlas"))[0].family, "Atlas")
  const box = page.boundingBox("#echo")!
  assert.equal(box.x, columns.width + columns.gap)
  assert.ok(Math.abs(box.width - width) < 0.001)
  const png = page.screenshot()
  await writeFile("advanced.png", png)
  assert.deepEqual(Image.fromEncoded(png).getPixel(10, 50), [...cyan.data])
  const pdf = await page.pdf()
  const printed = execFileSync("pdftoppm", ["-r", "96", "-singlefile", "-png", "-"], { input: pdf })
  assert.deepEqual(Image.fromEncoded(printed).getPixel(10, 50), [...cyan.data])
  assert.match(execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf }).toString(), /Alpha\s+Echo/)
} finally {
  page.close()
}
