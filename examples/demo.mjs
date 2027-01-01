// Run `npm run demo` from the repository root.

import { mkdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { Page } from "browser-typescript"

const input = new URL("./guide.html", import.meta.url)
const output = process.argv[2] ?? "build/guide.png"
const page = new Page({
  viewport: { width: 1000, height: 660 },
  fileRoot: dirname(fileURLToPath(input)),
})
try {
  await page.goto(input)
  if (page.errors.length) throw new Error(JSON.stringify(page.errors))
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, page.screenshot())
  console.log(page.title, page.boundingBox("figure"), output)
} finally {
  page.close()
}
