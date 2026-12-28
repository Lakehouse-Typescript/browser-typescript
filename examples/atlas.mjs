import { readFile, writeFile } from "node:fs/promises"
import { build } from "./atlas/site.mjs"
import { renderTour, desktop } from "./atlas/tour.mjs"

const input = await build()
await renderTour(await readFile(input, "utf8"), async (name, boxes, png, page) => {
  await writeFile(new URL(name + ".png", input), png)
  if (name === "itinerary") {
    page.resize({ width: 752, height: 990 })
    const pdf = await page.pdf({ format: "A4", margin: 30 })
    await writeFile(new URL("itinerary.pdf", input), pdf)
    page.resize(desktop)
  }
  console.log("Saved", name)
})
console.log("Verified planner, checkout, insights and reload.", input.href)
