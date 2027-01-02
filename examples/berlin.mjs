import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import { Page } from "browser-typescript"
import { video } from "./video.mjs"
import { compare } from "./berlin/compare.mjs"
import { arena, confetti } from "./berlin/scene.mjs"
import { football } from "./berlin/football.mjs"

const root = resolve("build/berlin")
const viewport = { width: 1440, height: 960 }
await mkdir(root, { recursive: true })
const layers = {
  "arena.svg": arena(),
  "ball.svg": football(),
  "paper-a.svg": confetti(76, 132),
  "paper-b.svg": confetti(32, 111),
  "display.woff": await readFile(new URL("./space-grotesk-latin-700-normal.woff", import.meta.url)),
}
for (const [file, data] of Object.entries(layers)) await writeFile(join(root, file), data)
const html = await readFile(new URL("./berlin/poster.html", import.meta.url), "utf8")
await writeFile(join(root, "index.html"), html)
let portable = html
for (const [file, data] of Object.entries(layers)) {
  const type = file.endsWith(".woff") ? "font/woff" : "image/svg+xml"
  portable = portable.replace(
    '"' + file + '"',
    '"data:' + type + ";base64," + Buffer.from(data).toString("base64") + '"',
  )
}
const license = await readFile(new URL("./Space-Grotesk-OFL.txt", import.meta.url), "utf8")
portable = portable.replace(
  "</body>",
  '<script type="text/plain" id="font-license">' + license + "</script></body>",
)
await writeFile(join(root, "berlin.html"), portable)
const page = new Page({
  viewport,
  graphics: true,
  javaScript: true,
  fontLoading: true,
  textLayout: "text-layout-typescript",
  fileRoot: root,
})
try {
  const started = performance.now()
  await page.goto(pathToFileURL(join(root, "index.html")))
  await page.document.fonts.ready
  assert.deepEqual(page.errors, [])
  assert.deepEqual(page.scriptErrors, [])
  assert.equal(page.getAnimations().length, 3)
  const loaded = performance.now()
  const png = page.screenshot({ time: 0 })
  const painted = performance.now()
  await writeFile(join(root, "berlin.png"), png)
  assert.deepEqual(page.errors, [])
  console.log(`Loaded in ${Math.round(loaded - started)} ms, painted in ${Math.round(painted - loaded)} ms`)
  const start = page.boundingBox("#ball")
  page.seek(2500)
  assert.ok(page.boundingBox("#ball").y < start.y)
  assert.ok(
    Buffer.from(page.screenshot({ time: 5000 })).equals(png),
    "The loop should close on the original frame",
  )
  if (process.argv.includes("--bench")) compare(page)
  if (process.argv.includes("--video")) {
    await video(page, join(root, "berlin.mp4"), 5)
    console.log("Saved the five-second loop in build/berlin/berlin.mp4")
  }
  page.seek(1250)
  await page.click("#ball")
  const held = page.boundingBox("#ball")
  page.seek(2100)
  assert.deepEqual(page.boundingBox("#ball"), held)
  await page.click("#ball")
  page.seek(2600)
  assert.notDeepEqual(page.boundingBox("#ball"), held)
  assert.deepEqual(page.scriptErrors, [])
} finally {
  page.close()
}
