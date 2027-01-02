# Canvas 2D

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/canvas` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/canvas/chart.mjs`.

Draw the [city bike chart](../examples/canvas/chart.mjs). Open `build/chart.png` and compare the gradient, legend and peak month marker with the [sample image](../examples/canvas/chart.png).

## Draw a scene

- [Draw a card](#draw-a-card) with a rounded path, a linear gradient and centered text. Use `Path2D` to reuse SVG path data for painting, clipping and hit testing.
- Measure and draw labels with the bundled Liberation Sans faces. Choose a baseline, text direction, kerning and spacing for each label.
- Decode a PNG with `loadImage`, then crop or scale it with `drawImage`. Use [CSS filters](#css-filters) for blur, color adjustments and shadows.
- Set `shadowOffsetX`, `shadowOffsetY` and `shadowBlur` in canvas pixels. A shape outside the canvas can cast a shadow into the visible area. A clip limits the final result.

For shadows and blur, allow room for the filter margins around the canvas. Each temporary bitmap supports up to 64 × 1024 × 1024 pixels, or 32 × 1024 × 1024 with the optional CSS filters. Canvas shadow offsets move the sampling area while keeping its size independent of the distance.

## Export the result

[Pass a canvas to Chart.js](#use-chartjs), then call `toBuffer()` to save a PNG. Use `readPixels()` for a copy of the RGBA bytes or `snapshot()` for a Skia image. The [canvas lifecycle](#canvas-lifecycle) explains how to track changes when caching renders.

## Exchange RGBA frames

Use `putImageData` for a byte-exact copy of a packed, top-to-bottom RGBA8 frame. It preserves straight alpha and the color bytes of transparent pixels. Use `drawImage` for scaling and compositing.

```ts
import { createCanvas } from "browser-typescript/canvas"

const width = 200
const height = 120
const canvas = createCanvas(width, height)
const ctx = canvas.getContext("2d")
const frame = { width, height, data: new Uint8Array(width * height * 4) }
frame.data.set([24, 150, 88, 128])
ctx.putImageData(frame, 0, 0)
const still = canvas.toImageData()
ctx.fillRect(16, 12, 5, 5)
canvas.toImageData(frame)
```

`still` holds an independent image. Passing a frame to `toImageData` fills and returns that same object. Its dimensions must match the canvas. Reuse it after the consumer finishes reading each frame.

Both operations accept `Uint8Array` and `Uint8ClampedArray` views, including Node.js buffers. Use `new ImageData(bytes, width, height)` to share the supplied bytes through a clamped view. The view starts at the original byte offset.

## Draw a card

Save this as `card.mjs` in the repository root. Run `node card.mjs` to create `card.png` with a white title on a blue-green gradient.

```js
import { writeFile } from "node:fs/promises"
import { createCanvas } from "browser-typescript/canvas"

const canvas = createCanvas(480, 180)
const ctx = canvas.getContext("2d")
const wash = ctx.createLinearGradient(0, 0, canvas.width, 0)
wash.addColorStop(0, "#104e61")
wash.addColorStop(1, "#00837d")
ctx.fillStyle = wash
ctx.beginPath()
ctx.roundRect(0, 0, 480, 180, 20)
ctx.fill()

ctx.font = "bold 36px sans-serif"
ctx.fillStyle = "white"
ctx.textAlign = "center"
ctx.textBaseline = "middle"
ctx.fillText("City bike trips", 240, 90)
await writeFile("card.png", canvas.toBuffer())
```

## Use Chart.js

[Chart.js in Node](https://www.chartjs.org/docs/latest/getting-started/using-from-node-js.html) accepts either a canvas or its 2D context. Save this as `trips.mjs` and run `node trips.mjs` to plot the May–July figures in `trips.png`. Save the PNG before calling `chart.destroy()`.

```js
import { writeFile } from "node:fs/promises"
import Chart from "chart.js/auto"
import { createCanvas } from "browser-typescript/canvas"

const canvas = createCanvas(600, 320)
const chart = new Chart(canvas, {
  type: "bar",
  data: {
    labels: ["May", "June", "July"],
    datasets: [{ label: "Trips in thousands", data: [61, 73, 81], backgroundColor: "#007d77" }],
  },
  options: { responsive: false, animation: false },
})
try {
  await writeFile("trips.png", canvas.toBuffer())
} finally {
  chart.destroy()
}
```

Chart.js declares its input using DOM types. In TypeScript, import `type ChartItem` from `chart.js` and pass `canvas as unknown as ChartItem` to the constructor. The [full demo](../examples/canvas/chart.mjs) includes a gradient, a custom legend and a marker for the peak month.

## Drawing surface

| Area   | Operations                                                                                                                                                                                                                             |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Paths  | Construct a `Path2D` from SVG path data or another path. Add lines, quadratic and cubic curves, tangent arcs, ellipses and rounded rectangles. Fill, stroke, clip and hit-test paths.                                                  |
| State  | Save and restore drawing state, change the transform with six numbers or a matrix object, and set line joins, caps and dashes. Angles use radians.                                                                                     |
| Paint  | Apply CSS named, hexadecimal, RGB and HSL colors, linear, radial and conic gradients, transformed image patterns, global alpha, composite modes, shadows and pixel blur.                                                               |
| Text   | Use `measureText`, `fillText` and `strokeText` with alignment, baselines, direction, kerning, spacing and an optional maximum width. Font families resolve to bundled Liberation Sans in regular, italic, bold and bold italic.        |
| Images | Decode PNG bytes with `loadImage(bytes)`. Pass a Skia image, canvas, registered owner or RGBA image to `drawImage` for placement, scaling or cropping. Use smoothing for linear sampling or turn it off for nearest-neighbor sampling. |
| Pixels | Use `createImageData`, `getImageData` and `putImageData` for straight-alpha sRGB RGBA bytes. Reads outside the bitmap return transparent black. Writes accept a dirty rectangle in source pixels.                                      |

## CSS filters

The [filter module](filter-effects.md) adds CSS color chains, opacity, drop shadows and blur to `ctx.filter`. The filter applies to each draw operation. `save()` and `restore()` preserve it.

## Canvas lifecycle

`createCanvas(width, height, options)` defaults to 300 × 150 transparent pixels. Each canvas keeps one 2D context. Setting either dimension or calling `resize(width, height)` clears the bitmap, drawing state and current path. The bitmap accepts integer dimensions starting at zero up to 64 × 1024 × 1024 pixels in total.

- `readPixels()` returns an independent `Uint8ClampedArray` in row order.
- `snapshot()` returns an immutable Skia `Image` and `toBuffer()` returns PNG bytes. Both operations require positive width and height.
- `toDataURL()` returns a PNG data URL. Zero-area canvases keep a usable context and return `data:,`.
- `version` increases when the bitmap is drawn into, written to or resized. Use `options.onChange` to invalidate a cached render.

To embed a drawing surface in a DOM element, pass the element as `options.owner`. The context exposes that element through `ctx.canvas`, and other contexts can use the registered element as an image source. Forward element dimension changes to `canvas.resize(width, height)` to keep the backing bitmap in sync.

## Check label placement

Change a month label in the chart to a longer name and render it again. Use [Text Layout](text-layout.md) to measure the new label, then compare its width with the space between ticks.
