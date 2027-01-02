import { mkdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"
import { Page } from "browser-typescript"
import { video } from "./video.mjs"

const input = new URL("./graphics.html", import.meta.url)
const page = new Page({
  viewport: { width: 960, height: 658 },
  graphics: true,
  javaScript: { timeoutMs: 5000 },
  textLayout: "text-layout-typescript",
  renderer: "skia-typescript",
  fileRoot: dirname(fileURLToPath(input)),
})
try {
  await page.goto(input)
  assert.deepEqual(page.errors, [])
  assert.deepEqual(page.scriptErrors, [])
  assert.equal(page.getAnimations().length, 3)
  await mkdir("build", { recursive: true })
  for (const time of [0, 3000, 6000]) {
    await writeFile("build/crossing-" + time + ".png", page.screenshot({ time }))
  }
  page.seek(3000)
  await writeFile("build/crossing.pdf", await page.pdf())
  const box = page.boundingBox("#cabin")
  await page.clickAt(box.x + box.width / 2, box.y + box.height / 2)
  assert.equal(page.text("button"), "RESUME RIDE")
  page.seek(4500)
  assert.deepEqual(page.boundingBox("#cabin"), box)
  await page.click("button")
  page.seek(5500)
  assert.ok(page.boundingBox("#car").x > box.x)
  assert.deepEqual(page.scriptErrors, [])
  console.log("Saved the departure, midpoint, summit and print edition in build/")
  if (process.argv.includes("--video")) {
    await page.goto(input)
    await video(page, "build/crossing.mp4", 12)
    console.log("Saved the 12-second round trip in build/crossing.mp4")
  }
} finally {
  page.close()
}
