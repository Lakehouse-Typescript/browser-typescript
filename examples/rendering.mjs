import { mkdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { Page } from "browser-typescript"

const input = new URL("./rendering.html", import.meta.url)
const page = new Page({
  viewport: { width: 960, height: 680 },
  fileRoot: dirname(fileURLToPath(input)),
  canvas: true,
  javaScript: { timeoutMs: 5000 },
  renderer: "skia-typescript",
  textLayout: "text-layout-typescript",
})
try {
  await page.goto(input)
  await page.click("#ridge")
  if (page.errors.length || page.scriptErrors.length)
    throw new Error(JSON.stringify([...page.errors, ...page.scriptErrors]))
  if (page.text("#distance") !== "12 km") throw new Error("The selected route did not change")
  await mkdir("build", { recursive: true })
  await writeFile("build/trail.png", page.screenshot())
  await writeFile("build/trail.pdf", await page.pdf({ author: "Field Atlas" }))
  console.log(page.title, page.text("#route"), "→ build/trail.png, build/trail.pdf")
} finally {
  page.close()
}
