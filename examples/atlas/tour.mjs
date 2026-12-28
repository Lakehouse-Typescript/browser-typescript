import assert from "node:assert/strict"
import { Page } from "browser-typescript"

export const origin = "https://atlas.test/"
export const desktop = { width: 1360, height: 980 }
const mobile = { width: 390, height: 920 }

// Replay the same interactions in the demo and in each reference engine.
export async function tour({
  click,
  fill,
  select,
  text,
  count,
  resize,
  scroll,
  box,
  clickAt,
  frame,
  reload,
}) {
  const expect = async (selector, value) => assert.equal(await text(selector), value, selector)
  await expect("#trip-count", "3")
  await frame("planner", [
    ".mast-inner",
    ".trip-hero",
    ".panorama",
    ".catalog",
    "#filter-toggle",
    "#card-lake",
    ".postcard",
    ".place-title",
    ".map-frame",
    "#pin-kulm",
    "#pin-kulm .pin-name",
  ])
  await scroll(520)
  const sticky = await box(".map-frame")
  assert.ok(Math.abs(sticky.y - 20) < 1, "Sticky map should stay 20px from the top, got " + sticky.y)
  await frame("scrolled", [".map-frame", "#pin-first", "#pin-lake", "#card-first"])
  await scroll(0)
  await resize(mobile)
  await frame("phone", [
    ".mast-inner",
    ".brand",
    ".trip-hero",
    ".panorama",
    ".search-tools",
    "#card-lake",
    ".postcard",
  ])
  await click("#list-map")
  await frame("map", [".map-frame", "#pin-valley", "#pin-kulm", ".zoom"])
  const base = await box("#map-world")
  await click("#closer")
  assert.ok(Math.abs((await box("#map-world")).width / base.width - 1.2) < 0.001)
  await click("#farther")
  assert.ok(Math.abs((await box("#map-world")).width - base.width) < 0.1)
  await click("#list-map")
  await resize(desktop)
  await click('[data-category="Lakes"]')
  assert.equal(await count(".place:not([hidden])"), 2)
  await click("#filter-toggle")
  await click("#free")
  assert.equal(await count(".place:not([hidden])"), 0)
  await click("#no-hits [data-reset]")
  await click("#filter-toggle")
  await fill("#search", "murren")
  assert.equal(await count(".place:not([hidden])"), 1)
  assert.equal(await count("#pin-murren:not([hidden])"), 1)
  await fill("#search", "")
  await scroll(0)
  const pin = await box("#pin-kulm")
  await clickAt(pin.x + pin.width / 2, pin.y + pin.height / 2)
  await expect("#details-kulm h2", "Harder Kulm")
  await click('[data-day="2"]')
  await click("#assign")
  await expect("#trip-count", "4")
  await click("#my-trip")
  assert.match(await text("#day-2"), /Grindelwald First.*Harder Kulm/s)
  await frame("itinerary", [".day-grid", "#day-2", ".trip-end"])
  await click('nav [data-view="shop"]')
  await frame("shop", ["#shop-main", ".shop-pack", ".shop-camera", ".shop-binoculars"])
  await resize(mobile)
  await frame("shop-phone", [".shop-pack", ".shop-flask"])
  await click('[data-shop-filter="trail"]')
  assert.equal(await count(".shop-product:not([hidden])"), 2)
  await click('[data-shop-product="pack"]')
  await click('[data-shop-option="1"]')
  await click("#shop-add")
  await click("[data-shop-plus]")
  await expect("#bag-count", "2")
  await reload()
  await expect("#bag-count", "2")
  await expect("#trip-count", "4")
  await click("#bag")
  await click("[data-shop-minus]")
  await resize(desktop)
  await click("#shop-checkout")
  await click('[data-shop-delivery="post"]')
  await expect("#shop-total", "CHF 112")
  await frame("checkout", ["#shop-order", "#shop-confirm"])
  await click("#shop-confirm")
  assert.match(await text("#shop-receipt"), /CHF 112/)
  await click("#shop-insights")
  await expect("#ins-total", "CHF 702")
  await frame("insights", [".ins-summary", "#ins-meter", "#ins-chart", "#ins-categories"])
  await resize(mobile)
  await frame("insights-phone", [".ins-summary", "#ins-chart"])
  await click('[data-ins-day="2"]')
  await click('[data-ins-category="activity"]')
  await expect("#ins-subtotal", "CHF 60")
  await expect("#ins-count", "2")
  await click("#ins-clear")
  await click("#ins-edit-budget")
  await fill("#ins-budget-input", "700")
  await click("#ins-save-budget")
  await expect("#ins-left", "CHF 2 over budget")
  await click("#ins-add")
  await fill("#ins-expense-name", "Picnic lunch")
  await fill("#ins-expense-amount", "-5")
  await click("#ins-save-expense")
  assert.match(await text("#ins-message-text"), /Enter an amount/)
  await expect("#ins-total", "CHF 702")
  await fill("#ins-expense-amount", "19.50")
  await select("#ins-expense-day", "3")
  await select("#ins-expense-category", "food")
  await click("#ins-save-expense")
  await expect("#ins-total", "CHF 721.50")
  await reload()
  await expect("#trip-count", "4")
  await click('nav [data-view="insights"]')
  await expect("#ins-total", "CHF 721.50")
  await expect("#ins-left", "CHF 21.50 over budget")
  await click('[data-ins-day="3"]')
  await click('[data-ins-category="food"]')
  await expect("#ins-subtotal", "CHF 53.50")
}

export async function renderTour(source, capture) {
  const page = new Page({
    viewport: desktop,
    graphics: true,
    advancedRendering: true,
    canvas: true,
    javaScript: { timeoutMs: 10000 },
  })
  const healthy = () => {
    assert.deepEqual(page.scriptErrors, [])
    assert.deepEqual(
      page.errors.map((e) => e.message),
      [],
    )
  }
  const box = (selector) => page.query(selector).getBoundingClientRect().toJSON()
  try {
    // Use an HTTP(S) origin for storage. All artwork, scripts and fonts are inline.
    await page.setContent(source, { url: origin })
    healthy()
    await tour({
      async click(selector) {
        assert.ok(page.boundingBox(selector), "Hidden or missing " + selector)
        await page.click(selector)
        healthy()
      },
      clickAt: (x, y) => page.clickAt(x, y),
      fill: (selector, value) => page.fill(selector, value),
      select: (selector, value) => page.fill(selector, value),
      text: (selector) => page.query(selector).textContent.trim(),
      count: (selector) => page.queryAll(selector).length,
      resize: (viewport) => page.resize(viewport),
      scroll: (y) => page.scrollTo(0, y),
      box,
      async reload() {
        await page.reload()
        healthy()
      },
      async frame(name, selectors) {
        healthy()
        const boxes = Object.fromEntries(selectors.map((sel) => [sel, box(sel)]))
        await capture(name, boxes, page.screenshot(), page)
      },
    })
    healthy()
  } finally {
    page.close()
  }
}
