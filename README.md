# Browser TypeScript - Capture web pages as PNGs and searchable PDFs

Open a page in Node.js, follow links and fill in forms. You can inspect the CSS behind a layout, take a PNG screenshot or save a searchable PDF. Control the DOM directly from Node.js or enable classic page scripts in an isolated QuickJS runtime.

Node.js 22.22.2+, 24.15+ or 26+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#command-line) · [Features](https://github.com/Lakehouse-Typescript/browser-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/browser-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![Field Atlas, a responsive guide to Lake Silvaplana rendered by the engine](examples/guide.png)

## Quick start

How does the [lake guide](examples/guide.html) fit on a phone? Run these commands from the repository root to render it at two widths and inspect the layout of its `h1`.

```sh
npm ci
npm run demo
node dist/cli.js inspect examples/guide.html --selector h1
node dist/cli.js render examples/guide.html build/phone.png --width 390 --height 720 --full-page
```

Compare the 1000 × 660 desktop view in `build/guide.png` with the full page at 390 pixels wide in `build/phone.png`. The [demo](examples/demo.mjs) waits for the images to load before taking the screenshot.

## Why is this bar 312 pixels wide?

Run `npm run demo:interactive`. The [trail log](examples/interactive.mjs) clicks through three of six stops, then writes `build/interactive.png` and `build/inspection.json`.

Three stops out of six puts you halfway along the trail. In CSS, `var(--distance)` resolves to `50%` of a 624-pixel track, or 312 pixels. The trace shows which rule wins, which ancestors clip the bar and when the engine paints it.

```js
const trace = page.inspect("#progress", { properties: ["width"] })
console.log(trace.cascade.width.winner.selector) // #progress.started
console.log(trace.layout.width.used) // 312
```

## Draw a chart and print it

The [route demo](examples/rendering.mjs) opens an [interactive trail profile](examples/rendering.html), selects the ridge route and saves the updated chart in two formats. The screenshot shows the route selector. The print stylesheet replaces it with a label for the elevation scale.

[![Ridge route elevation chart, drawn in the HTML canvas](examples/trail.png)](examples/rendering.html)

[Build the rendering packages](GUIDE.md#build-the-rendering-packages) to try the demo. Each feature is opt-in. Choose `canvas: true` for HTML canvases, `textLayout: "text-layout-typescript"` for OpenType shaping, and `await page.pdf()` for print output.

## Pause a cable car over the lake

Open [The lake crossing](examples/graphics.html) and click the cabin to pause the ride. The [render script](examples/graphics.mjs) captures the ride at departure, halfway across and at the summit. It saves the halfway view as a vector PDF and clicks the cabin to check that it stops.

[![Red cable car crossing an alpine lake halfway through the ride](examples/crossing.png)](examples/graphics.html)

[Build the graphics packages](GUIDE.md#capture-an-animation) and run `npm run demo:graphics`. Use `graphics: true` for 2D transforms, SVG scenes and a document timeline, or enable each feature separately. Call `page.seek(3000)` to jump to the three-second mark, halfway across the lake.

## Print a coastal journal

[The turning tide](examples/advanced.html) loads Space Grotesk from a local web font, casts a shadow under the compass and flows the journal across two columns. The second page pairs a tide sketch with the field notes.

[![A striped lighthouse and a sailboat at sunset in the Field Atlas coastal journal](examples/tides.png)](examples/advanced.html)

[Build all eleven packages](GUIDE.md#print-a-coastal-journal) and run `npm run demo:advanced`. The [demo](examples/advanced.mjs) saves both screen views and a two-page PDF. Set `advancedRendering: true` for the group or select `filters`, `fontLoading` and `fragmentation` individually.

## Plan a trip through the Bernese Oberland

[Field Atlas](GUIDE.md#run-field-atlas) connects a three-day itinerary, a gear shop and a spending dashboard. Pick a stop on the map, pack a bag and see the activity and gear costs show up in the daily chart.

[![The Field Atlas planner with Alpine illustrations, saved stops and a route across the map](examples/atlas-preview.png)](GUIDE.md#run-field-atlas)

Run `npm run build:atlas` and open `build/atlas/index.html` in a browser. The page includes its font, artwork and scripts for offline use. With [the rendering packages linked](GUIDE.md#print-a-coastal-journal), `npm run demo:atlas` replays the trip in Node.js and exports the itinerary as an A4 PDF.

## Use the library

To embed the browser in another project, run `npm pack` here and install the resulting archive there. The [page API guide](GUIDE.md) shows how to set a viewport, update the DOM and capture the result.

[Page scripts](GUIDE.md#run-page-scripts) · [Inspection](GUIDE.md#explain-a-rendered-element) · [Renderers](GUIDE.md#choose-a-renderer) · [Canvas and PDF](GUIDE.md#draw-and-print-the-same-page) · [CLI](GUIDE.md#command-line) · [Rendering features](FEATURES.md) · [Web Platform Tests](WPT.md) · [Development](GUIDE.md#development)

The code uses the [Apache License 2.0](LICENSE). The [Liberation fonts](fonts/OFL.txt) and the [Space Grotesk example font](examples/Space-Grotesk-OFL.txt) use the SIL Open Font License 1.1.

## Command line

After `npm run build`, use `node dist/cli.js --help` for options or `node dist/cli.js --version` to check the version. The installed command is `browser-ts`.

Use `node dist/cli.js text examples/guide.html --selector h1` to print `Lake Silvaplana`. A standalone `-h` opens help. In a render command, `-h 720` sets the viewport height to 720 pixels.

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `browser-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `browser-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/browser-ts" --version
```
