# Skia drawing

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/skia` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/skia/poster.mjs`.

[Coordinates and paint](#coordinates-and-paint) · [Geometry and canvas state](#geometry-and-canvas-state) · [Record and replay](#record-and-replay) · [Shading and compositing](#shading-and-compositing) · [Pixels and images](#pixels-and-images) · [Type](#type) · [Static SVG](#static-svg) · [Reference checks](#reference-checks)

The ESM entry point exports short names such as `Surface`, `Canvas`, `Path`, `Paint`, `Image`, `Matrix` and `Font`, plus corresponding names such as `SkSurface` and `SkPath`. Each pair refers to the same class. The API covers a CPU raster subset of [Skia](https://skia.org/docs/user/api/) with TypeScript options and ordinary garbage-collected objects.

## Coordinates and paint

- The origin is at the top left. Positive x points right and positive y points down. Angles use clockwise degrees.
- `rect(x, y, width, height)` and `ltrb(left, top, right, bottom)` create rectangles. A point is an `[x, y]` pair.
- Colors accept packed `0xAARRGGBB`, RGB or RGBA byte arrays, CSS names, `transparent`, RGB and RGBA hex, and numeric or percentage `rgb()` and `rgba()`. CSS hex puts alpha last. Paint alpha uses bytes. `setAlphaf()` takes a fraction.
- A fresh paint is opaque black, fill style, source-over, with binary pixel coverage. Set `antiAlias: true` for smooth edges. A stroke width of zero creates a one-device-pixel hairline.
- Styles include `fill`, `stroke` and `strokeAndFill`. Caps include `butt`, `round` and `square`. Joins include `miter`, `round` and `bevel`. The miter limit defaults to four. Dash intervals alternate positive on and off lengths.

```ts
import { Surface, Paint, Path, PathMeasure, rect } from "browser-typescript/skia"

const surface = new Surface(240, 140)
const canvas = surface.getCanvas()
const path = new Path().moveTo(12, 100).cubicTo(80, -20, 132, 175, 220, 24)
const pen = new Paint({ antiAlias: true, color: "#ec633c", style: "stroke" })
pen.setStrokeWidth(5).setStrokeCap("round").setDash([12, 9])
canvas.withSave((c) => {
  c.clipRect(rect(10, 10, 220, 120))
  c.drawPath(path, pen)
})
const measure = new PathMeasure(path)
const midpoint = measure.getPosTan(measure.getLength() / 2)
if (midpoint) canvas.drawCircle(...midpoint.position, 6, { color: "navy", antiAlias: true })
```

## Geometry and canvas state

`Path` builds contours from moves, lines, quadratics, weighted conics, cubics and close verbs. Add polygons, rectangles, round rectangles, arcs, circles and ovals. Use `cw` and `ccw` to set contour direction. The fill rules are `winding`, `evenOdd`, `inverseWinding` and `inverseEvenOdd`.

`getBounds()` includes control points. `computeTightBounds()` evaluates curve extrema. `contains()` tests filled geometry. `PathMeasure` works on one contour at a time, supports distance, position, unit tangent and subpath extraction, and advances with `nextContour()`. Its default flattening tolerance is 0.01 local units. SVG path import accepts absolute, relative, smooth and elliptical arc commands. Export approximates rational conics with line segments at the supplied tolerance.

`Matrix` represents affine transforms. `A.concat(B)` maps through B and then A. A canvas concatenates each transform on the right. `save()` returns the prior save count. Use `restoreToCount(count)` to unwind nested saves. `withSave()` restores state after a synchronous callback, including on exceptions. Clip intersections and differences stay in device space as the transform changes.

`saveLayer(paint)` isolates subsequent draws on transparent pixels. `restore()` combines the group using the saved alpha, color filter and blend mode. `clear()` replaces pixels inside the clip and uses device coordinates. `drawColor()` applies a blend mode to the clip.

## Record and replay

Use `Picture.record()` to capture drawing commands and draw them repeatedly at the destination resolution. A recording copies paths and paints. Its bounds describe the expected drawing area. Set an explicit clip for a hard boundary. Use `PictureRecorder.beginRecording()` and `finishRecordingAsPicture()` for a recording that spans several calls.

```ts
import { Picture, Surface, Matrix, rect } from "browser-typescript/skia"

const badge = Picture.record(rect(0, 0, 32, 32), (c) => {
  c.drawCircle(16, 16, 15, { color: "tomato", antiAlias: true })
  c.drawCircle(16, 16, 6, { color: "white", antiAlias: true })
})
const canvas = new Surface(160, 96).getCanvas()
canvas.drawPicture(badge)
canvas.drawPicture(badge, Matrix.translate(48, 0).concat(Matrix.scale(3)))
```

## Shading and compositing

`Shader.linearGradient`, `radialGradient` and `sweepGradient` accept an ordered color list, optional positions in [0, 1], tile mode and local matrix. Duplicate stops produce hard transitions. Tile modes are `clamp`, `repeat`, `mirror` and `decal`. A custom `Shader` samples local x and y and returns packed ARGB. Paint alpha modulates shader output. `ColorFilter.matrix()` accepts a row-major 4 × 5 matrix with normalized translations.

The renderer composites in premultiplied space and stores straight RGBA bytes. Import `blendModes` for all 29 supported names or call `blend(source, destination, mode)` to inspect a single pixel. Coverage mixes the composited result with the destination. The active-edge scan converter integrates horizontal spans at eight vertical samples per antialiased pixel. Curve subdivision adapts to the transform.

## Pixels and images

```ts
import { Image, Surface, rect } from "browser-typescript/skia"

export function thumbnail(png: Uint8Array) {
  const source = Image.fromEncoded(png)
  const output = new Surface(160, 160)
  const canvas = output.getCanvas()
  const side = Math.min(source.width, source.height)
  const crop = rect((source.width - side) / 2, (source.height - side) / 2, side, side)
  canvas.clipRoundRect(rect(0, 0, 160, 160), 24, 24, "intersect", true)
  canvas.drawImageRect(source, crop, rect(0, 0, 160, 160), {}, "linear")
  return output.encodeToBytes()
}
```

Surfaces accept positive integer dimensions up to 67,108,864 pixels. Each base surface or active layer uses four bytes per pixel. Each clip mask uses one byte per pixel. `readPixels()` returns a copy in row-major RGBA order. `writePixels()` copies a rectangular buffer in device coordinates and clips to the target dimensions. `getPixel(x, y)` returns four bytes.

`Image.fromRGBA()` copies raw bytes. `Image.fromEncoded()` reads PNG. `encodeToBytes()` writes 8-bit RGBA PNG. Image sampling supports nearest and premultiplied bilinear filtering. `makeShader()` provides tiled image fills. `blur(sigmaX, sigmaY)` applies a separable Gaussian with transparent edges.

## Type

```ts
import { readFileSync } from "node:fs"
import { Typeface, Font, Surface } from "browser-typescript/skia"

const face = Typeface.fromData(readFileSync("examples/space-grotesk-latin-700-normal.woff"))
const font = new Font(face, 36)
const surface = new Surface(320, 80)
const x = (surface.width - font.measureText("North Coast")) / 2
surface.getCanvas().drawText("North Coast", x, 52, font, { color: "navy", antiAlias: true })
```

Supply TTF, OTF or WOFF bytes. Text uses a baseline origin and OpenType glyph outlines. `measureText()` returns advance width, `getMetrics()` supplies ascent and descent, and `getPath()` converts a text run to drawable contours. Applications control line breaking and font choice.

### Shaped paragraphs

`drawShapedText()` accepts a text engine and its positioned runs. For example, using the built-in text layout module, a paragraph can use fallback fonts and visual bidirectional ordering.

```ts
import { TextLayout } from "browser-typescript/text-layout"
import { Surface } from "browser-typescript/skia"

const layout = new TextLayout([
  { id: "latin", data: latinFontBytes },
  { id: "arabic", data: arabicFontBytes },
])
const canvas = new Surface(420, 140).getCanvas()
const paragraph = layout.layout("Welcome مرحبا", { width: 380, fontSize: 32 })
for (const line of paragraph.lines) {
  canvas.drawShapedText(layout, line.runs, 20 + line.x, 10 + line.baseline, {
    color: "navy",
    antiAlias: true,
  })
}
```

Any engine implementing `TextOutliner<Run>` can supply the contours. Recording a picture captures those contours for replay at any scale.

## Static SVG

`renderSVG(source, options)` returns an image. Use `compileSVG(source)` to parse once and reuse the intrinsic dimensions and viewBox. Call `scene.render(options)` for pixels, `scene.toPicture(options)` for reusable vector commands or `scene.draw(canvas, options)` to draw inside the current transform and clip.

The static vocabulary includes nested viewports, groups, paths, lines, polylines, polygons, circles, ellipses, rectangles, text with styled spans and local `use` and `symbol` references. Provide `typeface` for text. The renderer handles viewBox alignment, meet and slice sizing, affine transforms, presentation attributes, inline styles, common embedded CSS selectors, group opacity, user-space and shape-relative clips, and linked linear and centered radial gradients. Lengths accept numbers, pixels, percentages and physical units. Supply self-contained artwork with local definitions. Clamped linear shaders expose read-only `linearGradientInfo` in drawing coordinates for vector backends.

## Reference checks

`npm run test:skia:parity` runs the same drawing operations on this library and a CanvasKit raster surface. It reports mean and maximum absolute differences in premultiplied RGBA byte values. Integer geometry and nearest-neighbor samples use exact comparisons. Gradients, blends and antialiased geometry use per-scene thresholds in the checkout’s `scripts/parity.mjs`. Antialias coverage, curve approximation and rounding can produce different edge pixels. These fixtures describe the tested subset. The implementation targets software rendering, affine geometry, sRGB bytes, single text runs and PNG exchange.

## Draw a PNG

Save this as `sunset.mjs` in the repository root and run `node sunset.mjs`. A circle filled with a gradient makes the sun. A single path draws the ridge in front of it.

```js
import { writeFile } from "node:fs/promises"
import { Surface, Path, Shader } from "browser-typescript/skia"

const surface = new Surface(480, 320)
const canvas = surface.getCanvas()
canvas.clear("#123d51")

const sunset = Shader.linearGradient([0, 44], [0, 276], ["#fa7049", "#ffe198"])
canvas.drawCircle(240, 160, 116, { shader: sunset, antiAlias: true })
const ridge = Path.fromSVGString("M0 238 L132 164 L209 230 L352 140 L480 215 V320 H0 Z")
canvas.drawPath(ridge, { color: "#187879", antiAlias: true })

await writeFile("sunset.png", surface.encodeToBytes())
```

Open `sunset.png` in the repository root to see the 480 × 320 image. To use the library in another project, create a local archive with `npm pack`.

## Command line

After `npm run build`, use `node dist/skia/cli.js --help` for options or `node dist/skia/cli.js --version` to check the version. The installed command is `skia-ts`.

Use `--scale 2` for a double-resolution export, then compare its pixel dimensions with the original using `inspect`. The [pixel exchange example](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs/blob/main/docs/guides/independent-packages.md#exchange-rgba-frames) checks colors across renderers.

[Browser canvas](#display-pixels-in-a-browser) · [Command line](#render-from-the-command-line) · [Font license](../examples/Space-Grotesk-OFL.txt)

## Canvas state

A surface owns the pixels. Its canvas tracks the transform and clip. Each draw takes a `Paint` or an options object. Call `makeImageSnapshot()` to keep an independent image while you continue drawing.

### Reuse the same canvas

Add a frame to the [sunset example](#draw-a-png). `withSave` restores the original transform and clip when the callback finishes. The drawing stays on the surface.

```ts
import { rect } from "browser-typescript/skia"

canvas.withSave((local) => {
  local.translate(12, 12)
  local.drawRoundRect(rect(0, 0, 456, 296), 10, 10, {
    color: "white",
    style: "stroke",
    strokeWidth: 2,
    antiAlias: true,
  })
})
const framed = surface.makeImageSnapshot()
canvas.clear("#123d51")
await writeFile("framed.png", framed.encodeToBytes())
```

For a sequence of drawings, create the surface once, save each finished frame, and clear the canvas before drawing the next one.

## Display pixels in a browser

`Image.fromImageData({ width, height, data })` copies packed RGBA bytes from a canvas or an image processor. Use `image.toImageData()` to send a snapshot to OpenCV, ImageMagick or FFmpeg while keeping the original image intact.

Use `Image.fromEncoded()` to load a PNG directly. This example expands an interlaced palette or grayscale image into an 8-bit RGBA PNG and preserves transparency in both Node.js and a browser.

```ts
import { Image } from "browser-typescript/skia"

export function normalizePng(bytes: Uint8Array) {
  return Image.fromEncoded(bytes).encodeToBytes()
}
```

Bundle the ESM entry point with your application. This example uses a canvas element named `preview`.

```ts
import { renderSVG } from "browser-typescript/skia"

const svg = '<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="36" fill="coral"/></svg>'
const image = renderSVG(svg, { scale: 3 })
const element = document.querySelector<HTMLCanvasElement>("#preview")!
element.width = image.width
element.height = image.height
const pixels = new ImageData(image.readPixels(), image.width, image.height)
element.getContext("2d")!.putImageData(pixels, 0, 0)
```

## Render from the command line

```sh
skia-ts render drawing.svg drawing.png --width 1200 --background white
skia-ts render labels.svg labels.png --font typeface.ttf
skia-ts render - - --scale 2 < drawing.svg > drawing.png
skia-ts inspect drawing.png
```

One dimension preserves the input aspect ratio. Two dimensions set the output viewport. Scale multiplies both dimensions. Use a local TTF, OTF or WOFF file for text. Both `skia-ts` and `skia-typescript` run the same command.

Run `npm run test:skia:browser` with Playwright Chromium installed to bundle the standalone rasterizer, render SVG and WOFF text in a browser, and compare the PNG bytes with the CLI output.
