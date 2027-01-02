import { deepEqual, equal, ok } from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { buildSync } from "esbuild"
import { chromium } from "playwright"

// Bundle the published entry point to catch accidental Node dependencies in the rasterizer.
export async function checkBrowserBundle(cwd, examples) {
  const bundle = buildSync({
    absWorkingDir: cwd,
    entryPoints: ["browser-typescript/skia"],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "Skia",
    minify: true,
    write: false,
  }).outputFiles[0]
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: "chrome" })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: bundle.text })
    const input = {
      font: readFileSync(join(examples, "space-grotesk-latin-700-normal.woff")).toString("base64"),
      svg: readFileSync(join(examples, "skia/sunset.svg"), "utf8"),
    }
    const result = await page.evaluate(async ({ svg, font }) => {
      const { Surface, Image: Raster, Typeface, Font, renderSVG } = Skia
      const face = Typeface.fromData(Uint8Array.from(atob(font), (v) => v.charCodeAt(0)))
      const surface = new Surface(240, 160),
        c = surface.getCanvas()
      c.drawImage(renderSVG(svg, { scale: 0.5 }), 0, 0)
      const png = surface.encodeToBytes()
      const roundtrip = Raster.fromEncoded(png)
      const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }))
      const ctx = document.createElement("canvas").getContext("2d")
      ctx.drawImage(bitmap, 0, 0)
      const sun = Array.from(ctx.getImageData(110, 67, 1, 1).data)
      c.clear().drawText("Hello", 2, 28, new Font(face, 26), { antiAlias: true })
      return {
        width: bitmap.width,
        height: bitmap.height,
        sun,
        decoded: roundtrip.getPixel(110, 67),
        fromBrowser: btoa(String.fromCharCode(...png)),
        textPixels: c.readPixels().filter((x) => x > 0).length,
      }
    }, input)
    equal(result.width, 240)
    equal(result.height, 160)
    ok(result.sun[0] > 220 && result.sun[1] < 185)
    deepEqual(result.sun, result.decoded)
    ok(
      Buffer.from(result.fromBrowser, "base64").equals(readFileSync(join(cwd, "scene.png"))),
      "Bundled Skia and the CLI should encode the same PNG",
    )
    ok(result.textPixels > 150)
    console.log(
      `Verified PNG bytes, browser decoding, SVG and WOFF text in Chromium ${browser.version()} (${bundle.contents.length} bundled bytes).`,
    )
  } finally {
    await browser.close()
  }
}
