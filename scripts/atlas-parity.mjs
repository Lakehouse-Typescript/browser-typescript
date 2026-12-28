// Local integration test. Serve the same bytes at a synthetic origin in every engine.
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { chromium, firefox, webkit } from "playwright"
import { site } from "../examples/atlas/site.mjs"
import { desktop, origin, renderTour, tour } from "../examples/atlas/tour.mjs"

const source = site()
const output = "build/atlas-parity"
await mkdir(output, { recursive: true })
const frames = new Map()
const failures = []
let rectangles = 0,
  images = 0

async function pixels(png) {
  const image = await loadImage(png)
  const { width, height } = image
  const ctx = createCanvas(width, height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return ctx.getImageData(0, 0, width, height)
}
function difference(a, b) {
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  let sum = 0
  for (let i = 0; i < a.data.length; i += 4)
    for (let j = i; j < i + 3; j++) sum += Math.abs(a.data[j] - b.data[j])
  return sum / (a.width * a.height * 3)
}
async function compare(engine, name, page) {
  const reference = frames.get(name)
  const label = engine + " " + name
  const boxes = await page.evaluate(
    (selectors) =>
      Object.fromEntries(
        selectors.map((selector) => [
          selector,
          document.querySelector(selector).getBoundingClientRect().toJSON(),
        ]),
      ),
    Object.keys(reference.boxes),
  )
  for (const [selector, box] of Object.entries(boxes)) {
    rectangles++
    const ours = reference.boxes[selector]
    assert.ok(
      box.width > 0 && box.height > 0 && ours.width > 0 && ours.height > 0,
      label + " missing " + selector,
    )
    for (const key of ["x", "y", "width", "height"]) {
      if (Math.abs(ours[key] - box[key]) > 4)
        failures.push(
          label + " " + selector + " " + key + " " + ours[key].toFixed(2) + " vs " + box[key].toFixed(2),
        )
    }
  }
  // Avoid hover effects and blinking carets in the reference captures.
  await page.mouse.move(0, 0)
  const png = await page.screenshot({ caret: "hide", animations: "disabled" })
  await writeFile(output + "/" + engine + "-" + name + ".png", png)
  const error = difference(reference.pixels, await pixels(png))
  images++
  // Mean absolute RGB error tolerates slight type and edge rasterization differences.
  if (error > 7) failures.push(label + " mean absolute RGB error " + error.toFixed(2) + " / 255")
  console.log(label, "RGB error", error.toFixed(2))
}
console.log("Running browser-typescript")
await renderTour(source, async (name, boxes, png) => {
  frames.set(name, { boxes, pixels: await pixels(png) })
  await writeFile(output + "/browser-typescript-" + name + ".png", png)
  console.log("Captured", name)
})
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: desktop, deviceScaleFactor: 1, reducedMotion: "reduce" })
    const errors = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.route("**/*", (route) => {
      if (route.request().url() === origin)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: source })
      errors.push("Unexpected request " + route.request().url().slice(0, 100))
      return route.abort()
    })
    const ready = () =>
      page.evaluate(async () => {
        await document.fonts.ready
      })
    await page.goto(origin)
    await ready()
    await tour({
      click: (selector) => page.locator(selector).click({ timeout: 8000 }),
      clickAt: (x, y) => page.mouse.click(x, y),
      fill: (selector, value) => page.locator(selector).fill(value),
      select: (selector, value) => page.locator(selector).selectOption(value),
      text: async (selector) => (await page.locator(selector).textContent()).trim(),
      count: (selector) => page.locator(selector).count(),
      resize: (viewport) => page.setViewportSize(viewport),
      scroll: (y) => page.evaluate((y) => window.scrollTo(0, y), y),
      box: (selector) => page.locator(selector).boundingBox(),
      async reload() {
        await page.reload()
        await ready()
      },
      frame: (name) => compare(engine.name(), name, page),
    })
    assert.deepEqual(errors, [], engine.name() + " page errors")
  } finally {
    await browser.close()
  }
}
assert.deepEqual(failures, [])
console.log("Passed all four tours,", rectangles, "bounding boxes and", images, "image comparisons.")
