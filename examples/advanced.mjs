import { mkdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"
import { Page } from "browser-typescript"

const input = new URL("./advanced.html", import.meta.url)
const page = new Page({
  viewport: { width: 960, height: 880 },
  advancedRendering: true,
  graphics: true,
  renderer: "skia-typescript",
  textLayout: "text-layout-typescript",
  fileRoot: dirname(fileURLToPath(input)),
})
try {
  await page.goto(input)
  await page.document.fonts.ready
  assert.deepEqual(page.errors, [])
  assert.equal((await page.document.fonts.load("700 78px Atlas"))[0]?.status, "loaded")
  await mkdir("build", { recursive: true })
  await writeFile("build/tides.png", page.screenshot())
  await writeFile(
    "build/tides-print.pdf",
    await page.pdf({ format: { width: 720, height: 660 }, author: "Field Atlas" }),
  )
  assert.equal(page.query(".story p").getClientRects().length, 2)
  await page.click('a[href="#chart"]')
  assert.equal(page.url, input.href + "#chart")
  await writeFile("build/tides-chart.png", page.screenshot())
  assert.deepEqual(page.errors, [])
  console.log("Saved both views and the print edition in build/")
} finally {
  page.close()
}
