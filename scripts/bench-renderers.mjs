// Local end-to-end timings. Reuse a tab per engine and rotate the starting
// engine between rounds. Document generation and correctness checks are untimed.
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { createHash } from "node:crypto"
import { Page } from "../dist/index.js"

const { values } = parseArgs({
  options: {
    original: { type: "string" },
    compare: { type: "string" },
    samples: { type: "string", default: "9" },
    chromium: { type: "boolean" },
  },
})
const count = Number(values.samples)
if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Expected a positive sample count")
const viewport = { width: 1000, height: 660 }
const guide = readFileSync(new URL("../examples/guide.html", import.meta.url), "utf8")
function rows(seed, code = String) {
  const start = seed * 1500
  return (
    "<!doctype html><style>body{margin:0;font:16px/20px Arial}article{padding:2px 8px}b{color:teal}</style>" +
    Array.from(
      { length: 1500 },
      (_, i) => "<article>Walk " + code(i + start) + " <b>Lake trail</b> in spring</article>",
    ).join("")
  )
}
const fixed = rows(0)
const labels = [
  "Guide HTML to PNG",
  "Repeat unchanged PNG",
  "1500 new numeric labels",
  "1500 repeated labels",
  "Resize and read height",
  "1500 new mixed labels",
]
function median(xs) {
  const sorted = [...xs].sort((a, b) => a - b)
  return (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex")
const engines = []
function local(name, Ctor) {
  const page = new Ctor({ viewport, historyLimit: 1 })
  engines.push({
    name,
    page,
    height: () => page.documentSize.height,
    resize: (size) => page.resize(size),
    times: labels.map(() => []),
  })
}
let browser
try {
  if (values.original) local("Original", (await import(pathToFileURL(values.original).href)).Page)
  if (values.compare) local("Previous", (await import(pathToFileURL(values.compare).href)).Page)
  local("Current", Page)
  if (values.chromium) {
    const { chromium } = await import("playwright")
    browser = await chromium.launch()
    const page = await browser.newPage({ viewport })
    engines.push({
      name: "Chromium",
      page,
      height: () => page.evaluate(() => document.documentElement.scrollHeight),
      resize: (size) => page.setViewportSize(size),
      times: labels.map(() => []),
    })
  }
  console.log("Node", process.version, "·", count, "timed rounds · median milliseconds · 1000 × 660")
  if (browser) console.log("Headless Chromium", browser.version(), "via Playwright, including transport")
  // The stable workload follows a fresh set of labels. Keeping it in a
  // separate font makes both cache-use patterns reproducible across runs.
  const stable = fixed.replace("20px Arial", "20px 'Liberation Mono'")
  for (let i = 0; i <= count; i++) {
    const changed = rows(i + 1)
    // Include distinct alphanumeric words which need general text shaping.
    const mixed = rows(i + 1, (n) => "TR-" + n.toString(36).toUpperCase()).replace(
      "20px Arial",
      "20px Georgia",
    )
    const captures = new Set()
    const order = engines.slice(i % engines.length).concat(engines.slice(0, i % engines.length))
    for (const { page, name, height, resize, times } of order) {
      const t0 = performance.now()
      await page.setContent(guide)
      const first = await page.screenshot()
      const t1 = performance.now()
      const repeat = await page.screenshot()
      const t2 = performance.now()
      await page.setContent(changed)
      const h1 = await height()
      const t3 = performance.now()
      await page.setContent(stable)
      const h2 = await height()
      const t4 = performance.now()
      await resize({ width: 490, height: 660 })
      const h3 = await height()
      const t5 = performance.now()
      await resize(viewport)
      const t6 = performance.now()
      await page.setContent(mixed)
      const h4 = await height()
      const t7 = performance.now()
      assert.deepEqual([h1, h2, h3, h4], [36000, 36000, 36000, 36000])
      const bytes = Buffer.from(first)
      assert.equal(bytes.readUInt32BE(16), viewport.width)
      assert.equal(bytes.readUInt32BE(20), viewport.height)
      assert.ok(bytes.equals(Buffer.from(repeat)), name + " repeat capture changed")
      if (name !== "Chromium") captures.add(digest(first))
      if (i) [t1 - t0, t2 - t1, t3 - t2, t4 - t3, t5 - t4, t7 - t6].forEach((v, k) => times[k].push(v))
    }
    assert.equal(captures.size, 1, "Guide output differs from baseline")
  }
  console.log("Workload".padEnd(27), ...engines.map((e) => e.name.padStart(11)))
  for (const [i, label] of labels.entries())
    console.log(label.padEnd(27), ...engines.map((e) => median(e.times[i]).toFixed(3).padStart(11)))
  if (values.compare || values.original) console.log("Guide PNGs match across local builds.")
  console.log("All document heights and repeat captures verified.")
} finally {
  for (const engine of engines) await engine.page.close()
  await browser?.close()
}
