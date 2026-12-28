# Browser page API and rendering guide

[Quick start](README.md) · [Forms](#navigate-and-submit-a-form) · [CLI](#command-line) · [Layout and rendering](#how-it-works) · [Development](#development)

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

## Choose a renderer

The default `"native"` renderer uses `@napi-rs/canvas`. For the TypeScript CPU rasterizer, install the optional `skia-typescript` peer. In a consuming project, install both packages together. For local development on Linux or macOS, run `npm ci` in this checkout and link the built sibling project as follows.

```sh
ln -s ../../skia-typescript node_modules/skia-typescript
npm run demo:interactive -- --skia
node dist/cli.js render examples/guide.html build/guide-skia.png --renderer skia-typescript --width 1000 --height 660
```

Set `renderer: "skia-typescript"` on a `Browser`, `Page` or `render` call, or select it per image with `page.screenshot({ renderer: "skia-typescript" })`. Both renderers use the same layout, native font measurements and image decoding. The peer draws paths, gradients, images, glyphs and opacity layers, then encodes the PNG. Text edges and antialiasing can vary between renderers. A requested renderer needs its own package installed.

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

### Measure performance

Run `npm run bench` from a checkout for an offline benchmark. It measures fresh pages, reflow, scrolling screenshots, hit testing, scoped text, form reads and search. Each row reports median wall time and process CPU time in milliseconds after one warm-up. The digest covers the returned PNG bytes or values read from the page.

To compare two builds, pass the previous build’s entry point. The benchmark alternates versions on each sample, verifies matching outputs and reports median wall times and speedups. For the most consistent timing, run on an idle machine.

```sh
npm run bench -- --samples 7 --compare ../previous-build/dist/index.js
```
