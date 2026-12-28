// Local, end-to-end HTML-to-PNG timings. Keep browser startup, fixture generation,
// assertions and reporting outside the timed sections.
import assert from "node:assert/strict"
import { parseArgs } from "node:util"
import { chromium } from "playwright"
import { Page } from "../dist/index.js"
import { site } from "../examples/atlas/site.mjs"
import { desktop as viewport, origin } from "../examples/atlas/tour.mjs"

const { values } = parseArgs({ options: { samples: { type: "string", default: "5" } } })
const samples = Number(values.samples)
if (!Number.isSafeInteger(samples) || samples < 1) throw new RangeError("Expected a positive sample count")
const source = site()
const labels = [
  "Load planner and capture PNG",
  "Scroll and capture sticky map",
  "Open insights and capture chart",
]
const results = new Map()
const median = (values) => {
  const sorted = values.slice().sort((a, b) => a - b)
  return (sorted[Math.floor((values.length - 1) / 2)] + sorted[Math.floor(values.length / 2)]) / 2
}

async function run(name, page, warmup) {
  const captures = [],
    times = []
  const evaluate = (source) => page.evaluate(source)
  const steps = [
    async () => {
      await page.setContent(source, page === local ? { url: origin } : undefined)
      await evaluate("document.fonts.ready.then(() => true)")
    },
    () => evaluate("window.scrollTo(0,520)"),
    () => evaluate(`document.querySelector('nav [data-view="insights"]').click()`),
  ]
  for (const [i, step] of steps.entries()) {
    const start = performance.now()
    await step()
    captures.push(await page.screenshot())
    times.push(performance.now() - start)
    if (i === 0) {
      assert.equal(await evaluate("document.querySelector('#trip-count').textContent"), "3")
      assert.equal(await evaluate("window.scrollY"), 0)
    }
    if (i === 1)
      assert.equal(await evaluate("document.querySelector('.map-frame').getBoundingClientRect().top"), 20)
    if (i === 2) assert.equal(await evaluate("document.querySelector('#ins-total').textContent"), "CHF 568")
  }
  for (const png of captures) {
    const header = Buffer.from(png.buffer, png.byteOffset, png.length)
    assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)], [viewport.width, viewport.height])
  }
  if (!warmup) results.get(name).push(times)
  console.log(name, warmup ? "warmup" : "measured", times.map((x) => x.toFixed(1)).join("  "))
}

const local = new Page({
  viewport,
  graphics: true,
  advancedRendering: true,
  canvas: true,
  historyLimit: 1,
  javaScript: { timeoutMs: 10000 },
})
const browser = await chromium.launch()
try {
  const remote = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  const errors = []
  remote.on("pageerror", (e) => errors.push(e.message))
  await remote.route("**/*", (route) =>
    route.request().url() === origin
      ? route.fulfill({ contentType: "text/html", body: "<!doctype html>" })
      : route.abort(),
  )
  await remote.goto(origin)
  const engines = [
    ["browser-typescript", local],
    ["Chromium", remote],
  ]
  for (const [name] of engines) results.set(name, [])
  console.log("Node", process.version, "Chromium", browser.version(), "via Playwright, including transport")
  for (let round = 0; round <= samples; round++) {
    for (const [name, page] of engines) {
      await run(name, page, round === 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(local.errors, [])
      assert.deepEqual(local.scriptErrors, [])
    }
    engines.reverse()
  }
  console.log("Median ms across", samples, "rounds at", viewport.width + "x" + viewport.height)
  console.table(
    labels.map((stage, i) => ({
      stage,
      ...Object.fromEntries(
        [...results].map(([name, rounds]) => [name, Number(median(rounds.map((row) => row[i])).toFixed(1))]),
      ),
    })),
  )
} finally {
  local.close()
  await browser.close()
}
