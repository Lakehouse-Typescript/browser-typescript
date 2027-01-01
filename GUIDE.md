# Browser page API and rendering guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI quick reference](README.md#command-line) · [Features](FEATURES.md)

[Forms](#navigate-and-submit-a-form) · [CLI](#command-line) · [Layout and rendering](#how-it-works) · [Development](#development)

## Work with a page

Use the `Page` class for an independent tab. Host code can listen for DOM events and update content. Page scripts are opt-in.

```js
import { writeFile } from "node:fs/promises"
import { Page } from "browser-typescript"

const page = new Page({ viewport: { width: 480, height: 240 } })
try {
  await page.setContent(`
    <style>
      body { margin: 24px; color: #153e38; font: 18px/1.5 Arial }
      button { padding: 8px 16px; border-radius: 20px }
    </style>
    <h1>Reading list</h1>
    <button>Add a book</button>
    <p>0 books</p>
  `)
  page.query("button").addEventListener("click", () => {
    page.query("p").textContent = "1 book"
  })
  await page.click("button")
  console.log(page.text("p"), page.boundingBox("button"))
  await writeFile("list.png", page.screenshot({ scale: 2 }))
} finally {
  page.close()
}
```

For one screenshot, `await render(html, { viewport, fullPage: true })` returns PNG bytes and closes the page for you.

## Preview and export selected pages

Use the same paper settings for PNG previews and PDF export. For a document
with at least three sheets, this example keeps the first and third.

```js
const paper = { format: "A4", margin: 24, pageRanges: "1, 3" }
for (const { pageNumber, pageCount, png } of page.printPreview({ ...paper, scale: 0.5 })) {
  await writeFile(`sheet-${pageNumber}-of-${pageCount}.png`, png)
}
await writeFile("highlights.pdf", await page.pdf(paper))
```

The preview iterator lays out the document once and paints one sheet per
iteration. The native renderer works with the core install. Use
`renderer: "skia-typescript"` with the Skia peer. At scale 1, preview
images use 96 pixels per inch. Paper dimensions and margins are in points.

Page numbers start at one and include blank sheets inserted for left and
right page breaks. The iterator reports the original numbers and total.
Use `"2-4, 7-"` for pages two through four and everything from seven onward,
or `"-3"` for the first three. Ranges are combined in document order.
An empty string selects the whole document. Invalid ranges and selections
that miss every sheet raise a range error.

The PDF renumbers links between retained pages and keeps links to the web.
Text that linked to an omitted page stays visible as plain content.
Use `time` in milliseconds to capture a chart at the same point in both
outputs. With the [rendering packages](#build-the-rendering-packages)
linked, run `node examples/print-preview.mjs` for a complete example.

## Run page scripts

Set `javaScript: true` on a `Browser`, `Page` or one-shot `render` call. Each document gets its own QuickJS runtime. Scripts and host code see the same DOM through a bridge that passes data and document-local node identifiers.

```js
import { Page } from "browser-typescript"

const page = new Page({ javaScript: true })
try {
  await page.setContent(`
    <button>Add a stop</button><output>0</output>
    <script>
      let count = 0
      document.querySelector("button").onclick = () => {
        document.querySelector("output").textContent = ++count
        console.log("Stops", count)
      }
    </script>
  `)
  await page.click("button")
  console.log(await page.evaluate("Promise.resolve(count)")) // 1
  console.log(page.text("output"), page.consoleMessages, page.scriptErrors)
} finally {
  page.close()
}
```

`await page.evaluate(source)` accepts JavaScript source text. It returns a JSON snapshot or `undefined` and awaits a returned promise. An evaluation error rejects the call. Page script failures appear in `page.scriptErrors`, console output in `page.consoleMessages`, and asset failures in `page.errors`. See [script behavior and limits](FEATURES.md#page-scripts) for scheduling, available DOM APIs and resource limits.

### Keep state across reloads

Set an HTTP or HTTPS URL on an inline document to give it an origin. Page scripts and the host window share each storage area. A `Browser` shares `localStorage` between same-origin tabs, and each tab keeps its own `sessionStorage`. Both stores live in memory.

```js
const page = new Page({ javaScript: true })
try {
  await page.setContent("<output></output>", { url: "https://atlas.test/" })
  await page.evaluate('localStorage.setItem("stop", "Harder Kulm")')
  await page.reload()
  console.log(page.document.defaultView.localStorage.getItem("stop")) // Harder Kulm
} finally {
  page.close()
}
```

## Explain a rendered element

`page.inspect(target, options)` accepts a selector or a connected element. It traces the current DOM and viewport on demand. Use `properties` to narrow the cascade to specific CSS longhands or custom properties. For a quick geometry read, use `page.boundingBox(target)`.

```js
const { cascade, layout, fragments, paint } = page.inspect("#progress", {
  properties: ["width", "background-color"],
})
console.log(cascade.width.winner, cascade.width.overridden)
console.log(layout.containingBlock, layout.width)
console.log(fragments, paint.clips)
```

Run `npm run demo:interactive` to reproduce this [example](examples/interactive.mjs). Each click updates a CSS variable. After three clicks, `#progress.started` wins over `#progress`, and `var(--distance)` resolves to `50%`. The percentage basis is 624 CSS pixels and the used border-box width is 312. Inspect `build/inspection.json` alongside `build/interactive.png`.

- `cascade` lists winning, overridden and invalid declarations, including source coordinates, specificity, layers, variable values and inheritance where applicable.
- `layout` explains the formatting context, containing block, sizing inputs, constraints, and flex or grid allocation. Inline text fragments and table rows take their dimensions from their formatting context. For hidden elements, check `layout.suppressedBy`.
- `fragments` lists document and client rectangles, paint order and the path through the paint tree. `paint` adds opacity, clipping and the viewport intersection. Visible rectangles use rectangular bounds before rounded corners and occlusion.

### Check what covers a button

Use viewport coordinates to inspect a point before clicking. `page.hitTestAll(x, y)` and `document.elementsFromPoint(x, y)` return a fresh array of elements from front to back. The DOM method also works inside page scripts.

```js
const button = page.query("button")
const { left, top, width, height } = button.getBoundingClientRect()
const x = left + width / 2
const y = top + height / 2
const target = page.hitTest(x, y)
if (target && !button.contains(target)) {
  console.log(page.hitTestAll(x, y).map((el) => el.id || el.localName))
}
```

The array includes transparent boxes that can intercept clicks. It skips clipped regions, hidden boxes and elements with `pointer-events: none`. The document element comes last for an in-viewport point. A point outside the viewport returns an empty array. Use `page.hitTest()` for the click target because text in a `display: contents` element can receive clicks even when the element itself generates zero boxes.

## Choose a renderer

The default `"native"` renderer uses `@napi-rs/canvas`. For the TypeScript CPU rasterizer, install the optional `skia-typescript` peer. In a consuming project, install both packages together. For local development on Linux or macOS, run `npm ci` in this checkout and link the built sibling project as follows.

```sh
ln -s ../../skia-typescript node_modules/skia-typescript
npm run demo:interactive -- --skia
node dist/cli.js render examples/guide.html build/guide-skia.png --renderer skia-typescript --width 1000 --height 660
```

Set `renderer: "skia-typescript"` on a `Browser`, `Page` or `render` call, or select it per image with `page.screenshot({ renderer: "skia-typescript" })`. Both renderers share layout and image decoding. The default text measurements come from native canvas. The peer draws paths, gradients, images, glyphs and opacity layers, then encodes the PNG. Text edges and antialiasing can vary between renderers. A requested renderer needs its own package installed.

## Build the rendering packages

For local development, put the five checkouts in the same directory. Start in their parent directory and run the following commands.

```sh
for name in skia-typescript text-layout-typescript pdf-typescript; do
  (cd "$name" && npm ci && npm run build)
done
(cd canvas-typescript && npm ci && npm run link:local && npm run build)
cd browser-typescript
npm ci
npm run link:renderers
npm run demo:rendering
```

Open `build/trail.png` and `build/trail.pdf`. The [demo](examples/rendering.mjs) clicks Ridge, checks the distance and exports the same live chart through both paths. To embed the packages in another application, run `npm pack` in each checkout, then pass all five archives to one `npm install` command in the application.

| Browser option or method                                          | Packages to install alongside the browser                        |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| `renderer: "skia-typescript"`                                     | `skia-typescript`                                                |
| `textLayout: "text-layout-typescript"` or `textLayout: { fonts }` | `text-layout-typescript`                                         |
| `canvas: true`                                                    | `canvas-typescript`, `skia-typescript`, `text-layout-typescript` |
| `page.pdf()` or `renderPDF()`                                     | `pdf-typescript`                                                 |

## Capture an animation

The three graphics options work independently. Set `graphics: true` to enable them together. An explicit option such as `animations: false` takes precedence over the group. Choose the PNG renderer, canvas API, text engine and page scripts separately.

| Option             | Peer packages                       | What it adds                                                                                |
| ------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| `compositor: true` | `compositor-typescript`             | Nested 2D transforms with matching client rectangles, hit testing, text ranges and painting |
| `svg: true`        | `svg-typescript`, `skia-typescript` | Reusable vector scenes for inline SVG and SVG images                                        |
| `animations: true` | `web-animations-typescript`         | A document clock, CSS keyframes, element animations and frame callbacks                     |

Start in the parent directory of the eight source checkouts. The local links point to the built sibling packages.

```sh
for name in skia-typescript text-layout-typescript compositor-typescript web-animations-typescript; do
  (cd "$name" && npm ci && npm run build)
done
for name in pdf-typescript canvas-typescript svg-typescript; do
  (cd "$name" && npm ci && npm run link:local && npm run build)
done
cd browser-typescript
npm ci
npm run link:graphics
npm run demo:graphics
```

Open [The lake crossing](examples/graphics.html) in a browser to play the ride. The [demo](examples/graphics.mjs) writes three PNGs and `build/crossing.pdf`. With FFmpeg and its libx264 encoder installed, `npm run demo:graphics -- --video` also saves the 12-second round trip to `build/crossing.mp4` at 24 frames per second.

```js
import { writeFile } from "node:fs/promises"
import { Page } from "browser-typescript"

const page = new Page({ graphics: true, viewport: { width: 240, height: 80 } })
try {
  await page.setContent(`
    <style>body { margin: 0 } svg { display: block }</style>
    <svg width="80" height="80" viewBox="0 0 80 80">
      <circle cx="40" cy="40" r="30" fill="#da4829"/>
    </svg>
  `)
  const ride = page.animate(
    "svg",
    { transform: ["translateX(0px)", "translateX(160px)"] },
    { duration: 1000, fill: "both" },
  )
  page.seek(500)
  console.log(page.boundingBox("svg")) // { x: 80, y: 0, width: 80, height: 80 }
  console.log(page.hitTest(120, 40).localName) // svg
  await writeFile("halfway.png", page.screenshot())
  ride.pause()
  await writeFile("halfway.pdf", await page.pdf())
} finally {
  page.close()
}
```

Each new document starts at zero milliseconds. Use `page.seek(ms)` to set a finite, nonnegative time, including an earlier frame. A seek samples animations and runs one batch of pending `requestAnimationFrame` callbacks. Callbacks queued during that batch run on the next seek. `performance.now()`, `document.timeline.currentTime` and `page.currentTime` share the same clock. Ordinary timers use wall time. A seek preserves script state and DOM edits. History restores each document’s own clock.

`page.screenshot({ time: 500 })` and `await page.pdf({ time: 500 })` seek before capture and leave the document at that time. For one-shot `render` and `renderPDF`, providing `time` enables the timeline automatically. Add `compositor: true` for rotations, scales and skews.

Use `page.getAnimations()` for the document, or pass an element or selector to limit the list. The same animations are accessible through `document.getAnimations()`, `element.getAnimations()` and `element.animate()` in the host and in enabled page scripts. Each handle supports `pause()`, `play()`, `reverse()`, `finish()`, `cancel()`, local time and playback rate. Read or edit keyframes and timing through `handle.effect`. Print styles apply to their own layout and preserve screen playback.

## Draw and print the same page

```js
import { writeFile } from "node:fs/promises"
import { Page } from "browser-typescript"

const page = new Page({
  viewport: { width: 400, height: 200 },
  canvas: true,
  textLayout: "text-layout-typescript",
  renderer: "skia-typescript",
})
try {
  await page.setContent(`
    <style>
      body { margin: 24px; font: 20px Arial; color: #143f3d }
      @media print { button { display: none } }
    </style>
    <p>12 km · Ridge route</p>
    <canvas width="352" height="28"></canvas>
    <button>Change route</button>
  `)
  const pen = page.document.querySelector("canvas").getContext("2d")
  pen.fillStyle = "#d5e8de"
  pen.fillRect(0, 0, 352, 20)
  pen.fillStyle = "#126659"
  pen.fillRect(0, 0, 264, 20)
  await writeFile("route.png", page.screenshot())
  await writeFile("route.pdf", await page.pdf({ title: "Ridge route", margin: 12 }))
} finally {
  page.close()
}
```

Host code can draw directly on the DOM canvas. Add `javaScript: true` to let page scripts draw into the same bitmap. Each element keeps its 2D context when its bitmap dimensions change. Assigning `width` or `height` clears the drawing and restores the default drawing state. Set CSS dimensions to scale the displayed bitmap. The next screenshot or print captures current pixels. In Node.js, Chart.js can take the canvas element directly with `responsive: false` and `animation: false`.

### Supply text fonts

Set `textLayout: "text-layout-typescript"` for OpenType shaping with the bundled Liberation fonts. For additional scripts, pass local font bytes. CSS family names select the supplied fonts. The browser uses the same shaped runs for measuring and painting into either PNG backend.

```js
import { readFile } from "node:fs/promises"
import { render } from "browser-typescript"

const fonts = [{ family: "Arabic", data: await readFile("NotoSansArabic-Regular.ttf") }]
const png = await render('<p dir="rtl" style="font:24px Arabic">مرحبا</p>', {
  textLayout: { fonts },
})
```

### Choose paper and media

`await page.pdf()` returns a `Uint8Array`. The default `"document"` format creates one sheet covering the full page at 72 points per 96 CSS pixels. `margin` adds space in points on all sides. Use `format: "A4"`, `"Letter"` or `{ width: 612, height: 792 }` for fixed paper dimensions in points. The browser fits the existing layout width inside the margins, then divides the height into pages. Set the viewport to choose the layout width. Paper dimensions extend up to 14,400 points per side, with up to 1,000 sheets per document.

Print uses a separate layout with `@media print`. Select `media: "screen"` for screen styles. Both preserve the open page and its scroll position. Use `break-before: page`, `break-after: page` and `break-inside: avoid` to guide pagination on fixed paper. Line boxes, images and canvases stay together when they fit. Set `title`, `author` and `background` to customize the document. The title defaults to the HTML title.

For a one-shot export, call `await renderPDF(html, { viewport, format: "A4", margin: 24 })`. Text and paths use PDF drawing commands. HTML canvases, photos and default SVG decoding use embedded images. With `svg: true`, paths, text outlines and clamped linear gradient fills stay vector. Group opacity and radial gradients can use a raster image for the affected SVG. Ordinary links and same-document fragment links remain clickable.

## Print a coastal journal

The [coastal journal](examples/advanced.html) illustrates three optional features. Each has its own switch. Set `advancedRendering: true` to enable the group. An explicit value such as `filters: false` overrides the group for that feature. The `graphics` group independently enables the SVG illustration, transforms and animation.

| Browser option        | Additional packages                                 | What it adds                                                                |
| --------------------- | --------------------------------------------------- | --------------------------------------------------------------------------- |
| `filters: true`       | `filter-effects-typescript`                         | CSS filter functions applied to each element and its descendants as a group |
| `fontLoading: true`   | `font-loading-typescript`, `text-layout-typescript` | Stylesheet fonts, Unicode subsets and a document font set                   |
| `fragmentation: true` | `css-fragmentation-typescript`                      | Multi-column layout and page break planning for fixed paper                 |

Start in the parent directory of the eleven checkouts. Build the optional filter package before linking the canvas package to include Canvas 2D filters.

```sh
for name in skia-typescript text-layout-typescript compositor-typescript web-animations-typescript filter-effects-typescript font-loading-typescript css-fragmentation-typescript; do
  (cd "$name" && npm ci && npm run build)
done
for name in pdf-typescript canvas-typescript svg-typescript; do
  (cd "$name" && npm ci && npm run link:local && npm run build)
done
cd browser-typescript
npm ci
npm run link:all
npm run demo:advanced
```

Open `build/tides.png`, `build/tides-chart.png` and `build/tides-print.pdf`. The [render script](examples/advanced.mjs) checks the font, prints both sheets and follows the link from the headland to the tide chart.

```js
import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { Page } from "browser-typescript"

const fileRoot = resolve("examples")
const page = new Page({
  viewport: { width: 960, height: 880 },
  fileRoot,
  advancedRendering: true,
  graphics: true,
  renderer: "skia-typescript",
  textLayout: "text-layout-typescript",
})
try {
  await page.goto(pathToFileURL(resolve(fileRoot, "advanced.html")))
  const fonts = await page.document.fonts.ready
  console.log(await fonts.load("700 78px Atlas"))
  console.log(page.query(".story p").getClientRects().length)
  await writeFile("journal.pdf", await page.pdf({ format: { width: 720, height: 660 } }))
} finally {
  page.close()
}
```

Web fonts load alongside page assets. After editing a stylesheet, call `await page.refreshAssets()` to collect its new sources. Inspect `page.errors` and the individual face statuses for fallback details. Local source names resolve against the bundled Liberation faces. The same font set is available to enabled page scripts.

Use `page.pdf({ format: "A4", fragmentation: true })` to enable column and break planning for one export. The screen keeps its current layout. The default document format continues to produce one continuous sheet. For labels that should remain selectable, place the CSS filter on a sibling illustration, as in the compass example.

## Run Field Atlas

The [site builder](examples/atlas/site.mjs) combines local SVG scenes, a map, a catalogue, a canvas chart and a print stylesheet into one HTML file. Run `npm run build:atlas` with Node.js and open `build/atlas/index.html` in your browser. The map, prices and purchases are illustrative. The site keeps a working copy in memory and saves changes to local storage when available.

For the full rendering demo, [build and link all eleven packages](#print-a-coastal-journal) and run the commands below in the browser checkout.

```sh
npm run demo:atlas
npx playwright install chromium firefox webkit
npm run test:atlas:parity
```

The [demo](examples/atlas.mjs) loads the assembled HTML with `page.setContent` at a synthetic HTTPS origin. Open `build/atlas/planner.png`, `build/atlas/phone.png` and `build/atlas/map.png` for the opening views. The shared [tour](examples/atlas/tour.mjs) exercises three linked workflows.

1. Scroll the sticky map, switch between the list and map on a phone, zoom, combine filters and search for Mürren. Click the Harder Kulm pin by its screen coordinates and assign it to day two. The printable itinerary in `build/atlas/itinerary.pdf` includes four stops and CHF 102 in activities.
2. Pick the 24 L daypack, change the quantity, reload the bag and choose postal delivery. The demo order adds CHF 112 to the trip.
3. Filter the chart to day two and activities to see CHF 60. Change the budget, try an invalid amount, add a CHF 19.50 lunch and reload. The trip now totals CHF 721.50, including CHF 488 of sample expenses.

The [local comparison](scripts/atlas-parity.mjs) replays these interactions in browser-typescript, Chromium, Firefox and WebKit. Each engine gets the same HTML. Inspect all four sets of captures in `build/atlas-parity/`. Layout checks allow four CSS pixels per coordinate or dimension. Screenshots allow a mean absolute difference of seven levels per RGB channel on a 0–255 scale to accommodate font rasterization and antialiasing.

## Navigate and submit a form

A `Browser` groups tabs with shared cookies and independent histories. This example uses an in-memory HTTP response so the entire trip works offline.

```js
import { Browser } from "browser-typescript"

const browser = new Browser({
  fetch: async (url) => {
    const query = new URL(url).searchParams.get("q")
    const text = query === "Engadin" ? "Lake Silvaplana" : "Try another place"
    return new Response(`<h1>${text}</h1>`, {
      headers: { "content-type": "text/html; charset=utf-8" },
    })
  },
})
try {
  const page = browser.newPage()
  await page.setContent('<form action="/search"><input name="q" required><button>Search</button></form>', {
    url: "https://atlas.example/",
  })
  page.fill("input", "Engadin")
  await page.click("button")
  console.log(page.url, page.text("h1"))
  page.back()
  console.log(page.query("input").value)
} finally {
  browser.close()
}
```

For HTTP or HTTPS, use `await browser.open(url)` or `await page.goto(url)`. A navigation resolves with the final URL, HTTP status and content type after the document and its assets load. See [loading and limits](FEATURES.md#loading-and-limits) for cookies, file access, cancellation and resource budgets.

## Command line

The installed commands `browser-ts` and `browser-typescript` accept a path, URL or `-` for HTML on stdin. From a checkout use `node dist/cli.js` in place of `browser-ts`.

```sh
browser-ts render examples/guide.html guide.png --width 1000 --height 660
browser-ts pdf examples/guide.html guide.pdf --format A4 --margin 24 --media print
browser-ts pdf examples/rendering.html route.pdf --width 960 --height 680 --canvas --javascript --text-layout text-layout-typescript
browser-ts render examples/graphics.html halfway.png --graphics --time 3000 --width 960 --height 658
browser-ts pdf examples/graphics.html halfway.pdf --graphics --time 3000 --width 960 --height 658
browser-ts render examples/advanced.html tides.png --advanced-rendering --graphics --renderer skia-typescript --text-layout text-layout-typescript --width 960 --height 880
browser-ts inspect examples/guide.html --selector 'dl div'
browser-ts inspect examples/guide.html -s figure --property width --property margin-left
browser-ts inspect examples/guide.html -s h1 --explain
browser-ts evaluate examples/guide.html --expression 'document.querySelector("h1").innerText'
printf '<p>Ready</p><script>document.querySelector("p").textContent="Done"</script>' | browser-ts text - --javascript
browser-ts text examples/guide.html -s h1
browser-ts links examples/guide.html
printf '<main>Hello</main>' | browser-ts html -
printf '<h1>Postcard</h1>' | browser-ts render - - --scale 2 > postcard.png
```

Use `--advanced-rendering` for web fonts, filters and fragmentation or select `--font-loading`, `--filters` and `--fragmentation` individually. Use `--graphics` for the graphics group or select `--compositor`, `--svg` and `--animations` individually. `--time` enables the timeline and sets the capture or inspection time in milliseconds.

`inspect` prints JSON with the URL, status, title, viewport, document size, element boxes, text and asset errors. Add `--explain` for a full trace under each element’s `inspection` key, or repeat `--property` for selected properties. `--javascript` enables page scripts and adds diagnostics to inspection output. `evaluate` enables scripts automatically and prints the result as JSON. Use `--script-timeout 2000` to allow two seconds per turn. `browser-ts --help` shows all options.

## How it works

The TypeScript engine resolves CSS, computes layout, paints boxes and text, and manages page state. It uses jsdom for HTML parsing, DOM events and selectors, PostCSS for stylesheets and `@napi-rs/canvas` for native Skia rasterization. Playwright runs the optional comparison suite. See the [feature guide](FEATURES.md) for supported layouts and rendering details.

## Development

```sh
npm test
npm run test:package
npm run test:wpt
npx playwright install chromium firefox webkit
npm run test:parity
```

`npm test` builds, checks the public types and runs the local test suite. The package check installs the archive into a fresh project, compiles a strict TypeScript consumer, runs both CLI names and reproduces the example PNG. Run the [offline Web Platform Tests](WPT.md) separately for upstream reference images and DOM assertions. Use trusted checkouts for these local tests. The [browser comparison](scripts/parity.mjs) measures bounding boxes and pixel differences against Chromium, Firefox and WebKit at two viewport sizes. Playwright requires its platform libraries for this optional check.

Run `npm run test:parity -- --chromium` to compare only against Playwright Chromium. To use an existing Chromium executable, run `npm run test:parity -- --chromium-path /path/to/chromium`. The Chromium checks also compare client dimensions and border insets, the top hit target and the complete stack of elements at each sampled point. A fixed seed generates 40 overlapping groups with 160 tiles. The test samples 5,000 points per viewport on this fixture.

### Verify the rendering packages

With the five checkouts built and linked, install the Poppler command-line tools and run `npm run test:rendering`. This checks live canvas updates, shaped text, print styles, page breaks, embedded fonts, link destinations and pixels in the rendered PDF. Run `npm run test:rendering:package` to pack all five projects, install their archives in a temporary application and compile a strict TypeScript consumer. These checks run locally.

For all eight packages use `npm run test:graphics` for transforms, playback, script interaction and SVG print checks. Run `npm run test:graphics:parity` to compare geometry, hit testing and interior colors at five times in Chromium, Firefox and WebKit. `npm run test:graphics:package` installs all eight archives together, type-checks both consumers and reproduces the previews through the library and CLI.

With all eleven packages linked, run `npm run test:advanced` for web fonts, filters, multi-column text, combined captures and print. Use `npm run test:advanced:parity` for a two-width comparison with Chromium, Firefox and WebKit. Run `npm run test:advanced:package` to install all eleven archives in a fresh application, compile the three typed examples and reproduce the three illustrated demos.

### Measure performance

For a full application, run `npm run bench:atlas -- --samples 7` with the [Field Atlas prerequisites](#run-field-atlas). The [benchmark](scripts/bench-atlas.mjs) measures HTML to first PNG, a scroll to the sticky map and a switch to the canvas dashboard. Each stage includes its own 1360 × 980 PNG. The benchmark reuses a tab in each engine, runs one warmup, alternates the starting engine and reports median milliseconds. Chromium timings include Playwright transport. These timings describe the local capture workflow.

Run `npm run bench` from a checkout for an offline benchmark. It measures fresh pages, reflow, scrolling screenshots, hit testing, scoped text, form reads and search. Each row reports median wall time and process CPU time in milliseconds after one warm-up. The digest covers the returned PNG bytes or values read from the page.

To compare two builds, pass the previous build’s entry point. The benchmark alternates versions on each sample, verifies matching outputs and reports median wall times and speedups. For the most consistent timing, run on an idle machine.

```sh
npm run bench -- --samples 7 --compare ../previous-build/dist/index.js
```

For an end-to-end comparison on a reused page, run the renderer benchmark. The optional `--original` and `--compare` flags accept local entry points. Use `--chromium` with Playwright Chromium installed to include the cost of the browser connection. Each round rotates the starting engine. The benchmark checks image dimensions, local PNG equality, repeat captures and document heights outside the timed sections.

```sh
npm run bench:renderers -- --samples 11 --chromium
```

The first capture includes loading the guide, layout and PNG encoding. The repeat capture measures retrieval of an unchanged image. Fresh numeric labels, repeated labels and fresh alphanumeric labels exercise different text measurement paths. Resize measures a viewport change followed by a document height read.
