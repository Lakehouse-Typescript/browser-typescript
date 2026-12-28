# Browser TypeScript — HTML layout and PNG screenshots in Node.js

Open HTML, inspect CSS layout and render screenshots from TypeScript. Use the same page to follow links, fill forms and measure elements. Control the DOM from Node.js, or enable classic page scripts in an isolated QuickJS runtime.

![Field Atlas, a responsive guide to Lake Silvaplana rendered by the engine](examples/guide.png)

## Quick start

Use Node.js 22.22.2+ on the 22.x line, 24.15+ on the 24.x line or Node.js 26+. In this checkout, render the [sample page](examples/guide.html) at two widths.

```sh
npm ci
npm run demo
node dist/cli.js inspect examples/guide.html --selector h1
node dist/cli.js render examples/guide.html build/phone.png --width 390 --height 720 --full-page
```

Open `build/guide.png` for the 1000 × 660 desktop view and `build/phone.png` for the full page at 390 pixels wide. The [demo](examples/demo.mjs) loads the HTML and waits for its images before saving the PNG.

## Why is this bar 312 pixels wide?

Run `npm run demo:interactive`. The [trail log](examples/interactive.mjs) clicks through three of six stops, then writes `build/interactive.png` and `build/inspection.json`. The trace follows the winning CSS rule through `var(--distance)` to `50%` of a 624-pixel track. It also shows the overridden rule, clipping ancestors and paint order.

```js
const trace = page.inspect("#progress", { properties: ["width"] })
console.log(trace.cascade.width.winner.selector) // #progress.started
console.log(trace.layout.width.used) // 312
```

## Use the library

To embed the browser in another project, run `npm pack` here and install the resulting archive there. The [page API guide](GUIDE.md) shows how to set a viewport, update the DOM and capture the result.

[Page scripts](GUIDE.md#run-page-scripts) · [Inspection](GUIDE.md#explain-a-rendered-element) · [Renderers](GUIDE.md#choose-a-renderer) · [CLI](GUIDE.md#command-line) · [Rendering features](FEATURES.md) · [Web Platform Tests](WPT.md) · [Development](GUIDE.md#development)

The code uses the [Apache License 2.0](LICENSE). The bundled Liberation font files use the [SIL Open Font License 1.1](fonts/OFL.txt).
