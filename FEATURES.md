# Browser TypeScript feature guide

The engine renders HTML and CSS in Node.js. Use it for server-rendered documents, local previews, offline fixtures, interactive forms and image generation. Control the document from the host or enable classic page scripts. For an app that needs a complete browser environment, supply a rendered HTML snapshot.

## Pages and navigation

| Operation                                      | Behavior                                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new Page(options)`                            | Create one independent page at `about:blank` with a 1280 × 720 default viewport.                                                                 |
| `new Browser(options)`                         | Share a cookie jar, transport and default settings across tabs.                                                                                  |
| `browser.newPage()`, `await browser.open(url)` | Create a blank tab or open a URL in a new tab. `browser.pages` lists open tabs.                                                                  |
| `await page.setContent(html, { url })`         | Parse HTML. The optional URL sets the origin and base for relative navigation. A document’s `base` element participates in URL resolution.       |
| `await page.goto(url)`                         | Load an absolute or relative URL. Inspect `url`, `status`, `title` and `errors` on the page.                                                     |
| `page.back()`, `page.forward()`                | Traverse history synchronously. A restored document keeps its DOM, field values and scroll position. At a history boundary the result is `null`. |
| `await page.reload()`                          | Reload a URL with GET or parse the original inline source again.                                                                                 |
| `page.close()`, `browser.close()`              | Cancel pending requests and release documents. Both classes support explicit resource management with `using`.                                   |

`historyLimit` defaults to 32 entries per tab. `page.history` lists the URLs. `canGoBack` and `canGoForward` reflect the active entry. Normal navigation discards the forward branch. Use `{ replace: true }` to update the current entry. Fragment links within a document preserve the DOM and dispatch `hashchange`.

The latest navigation wins. Use `page.stop()` or pass an `AbortSignal` in `{ signal }` to interrupt a request. A failed load keeps the previous page active. HTTP error pages render with their response status.

## Page scripts

Enable `javaScript: true` for classic scripts, HTML event handlers and `page.evaluate(source)`. The [page script example](GUIDE.md#run-page-scripts) shows a click handler and a promise. The default mode leaves page scripts inert and skips linked script requests.

- **Execution** starts on the fully parsed document after asset loading. Inline and external classic scripts run in source order, with external `defer` scripts last. `async` sources use the same deterministic order as ordinary scripts. The runtime dispatches readiness and load events. Modules, dynamic script loading and incremental parsing are outside this subset.
- **DOM access** includes queries, node creation and edits, attributes, classes, datasets, inline and computed styles, form values, rectangles, hit testing, media queries, scrolling and event listeners. Use the host page API for navigation, submission and asset refresh. The guest receives browser-facing operations through a data bridge. The host retains control of filesystem access and network requests.
- **Scheduling** includes promises, microtasks, timers and animation frame callbacks. Navigation pauses the old document’s timers, and history restoration resumes them. Closing the document releases its runtime. Pending evaluations reject when their document becomes inactive.
- **Limits** default to `javaScript: { timeoutMs: 1000, memoryLimitBytes: 33554432 }`. The timeout applies per script, evaluation or event turn and to pending evaluation promises. The heap budget applies to QuickJS per document. DOM work, image decoding and other host allocations use host resources. Use a restricted transport and process isolation for untrusted inputs.
- **Capacity** includes up to 256 startup scripts, 256 concurrent timers, 4,096 listener registrations and 50,000 distinct node handles per document lifetime. Each turn has a budget of 40,000 bridge messages and 8 MiB of serialized data. Diagnostics retain the first 100 script errors and the latest 100 console messages.

## Inspect and interact

| API                                                    | Result                                                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `page.document`, `page.content()`                      | Live DOM and serialized markup.                                                                                                 |
| `page.query(selector)`, `page.queryAll(selector)`      | The first matching element or `null`, and an array of all matches.                                                              |
| `page.text(target?)`                                   | Rendered text with line breaks. The default target is the document.                                                             |
| `page.find(text)`                                      | Case-insensitive literal matches with text, common ancestor and document rectangle. Whitespace can span runs and wrapped lines. |
| `page.links()`                                         | Labels and resolved URLs in document order.                                                                                     |
| `page.style(target)`                                   | A snapshot of the cascade with kebab-case keys. Use `getComputedStyle` for resolved box dimensions.                             |
| `page.inspect(target, { properties })`                 | A [cascade, layout and paint trace](GUIDE.md#explain-a-rendered-element) for a connected element.                               |
| `page.boundingBox(target)`                             | The union of the element’s border boxes in document coordinates, or `null` for a missing or unlaid-out element.                 |
| `page.hitTest(x, y)`                                   | The frontmost element at a viewport point, or `null` outside the viewport.                                                      |
| `page.fill(target, value)`                             | Edit an input or textarea, or choose an enabled select option by value.                                                         |
| `await page.click(target)`, `await page.clickAt(x, y)` | Dispatch a click, toggle controls or follow a link.                                                                             |
| `await page.submit(target)`                            | Validate and submit a form using GET or URL-encoded POST.                                                                       |

A target can be a CSS selector or a connected element from the current document. Click and submit resolve with a navigation result when they open a document or follow a fragment, and `null` for a local action. DOM listeners can cancel a default action with `preventDefault()`. Links open in the active tab.

### Mutations and coordinates

Update text, attributes, inline declarations, style element text or control values through the DOM. The next layout read reflects those edits. Call `await page.refreshAssets()` after changing an image, SVG or stylesheet source.

`page.resize({ width, height })` recalculates media queries and layout. Observe changes through `window.matchMedia` and the window’s `resize` event. `page.scrollTo(x, y)` clamps offsets to the document. `page.scrollIntoView(target)` moves a target into view. Read `page.viewport`, `page.documentSize` and `page.scrollPosition` for the current dimensions and offsets.

All measurements use CSS pixels. DOM `getBoundingClientRect()`, `getClientRects()` and `document.elementFromPoint()` use viewport coordinates. Add the scroll offsets to convert viewport points to document points.

## Screenshot output

`page.screenshot({ fullPage, scale, background, renderer })` returns a PNG as a `Uint8Array`. The default captures the viewport at scale 1 over white. Use `background: "transparent"` for an alpha canvas, `scale: 2` for double pixel density or `fullPage: true` for the whole scrollable document. Full-page capture preserves the layout viewport and positions fixed boxes at the top of the image.

[Choose a renderer](GUIDE.md#choose-a-renderer) to switch between native canvas and the optional `skia-typescript` peer. The maximum output is 32,768 pixels on either axis and 33,554,432 pixels in total. The engine draws with Liberation Sans, Serif and Mono in regular, bold, italic and bold italic. Font aliases map common Arial, Helvetica, Times, Georgia and Courier stacks to the bundled faces. Missing glyphs use platform fallback.

## Rendering scope

- **CSS** covers inline, embedded, linked and imported styles, selector specificity, important declarations, source order, inheritance, custom properties, nested rules, nested cascade layers and common feature and viewport queries. Lengths include percentages, font and viewport units, absolute units and CSS math.
- **Flow** covers horizontal block and inline layout, box sizing, min/max dimensions, centered blocks, adjoining margins, text wrapping, preformatted text, simple lists and relative, absolute and fixed positioning. CSS translations support `translate`, `translateX`, `translateY` and zero-depth `translate3d` with lengths and percentages.
- **Flex** covers rows, columns, reverse directions, order, gaps, wrapping, growth, shrinking, automatic margins and common alignment modes.
- **Grid** covers explicit columns and rows, automatic row flow, line numbers, spans, fixed and fractional tracks, repeat, auto-fit, auto-fill and common minmax patterns.
- **Tables** cover row groups, column sizing, cell padding, spacing, column spans and captions.
- **Painting** covers backgrounds, linear gradients, borders, rounded corners, overflow clips, shadows, opacity groups, text decorations, raster images, self-contained SVG, object fitting and common form controls.

The comparison fixtures focus on horizontal layout and static painting. Complex writing systems, floats, rotation and scaling, named grid areas, row-spanning table cells, nested browsing contexts, external web fonts, animation, audio and video playback are outside this release’s scope. Platform text rasterizers can produce small differences in glyph edges.

## Loading and limits

The loader accepts HTTP, HTTPS, data URLs and explicitly rooted local files. It displays HTML, XHTML, plain text, JSON and supported images. The CLI uses the input file’s real parent directory as its local root. For library use, set `fileRoot` and pass a file URL to `goto`. Local paths are checked after symbolic link resolution.

| Option          | Default         | Purpose                                                                                                                                                                                                   |
| --------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch`         | Node.js fetch   | Inject an HTTP transport. The loader passes a URL and request options including manual redirects and a signal.                                                                                            |
| `subresources`  | `"same-origin"` | Allow same-origin linked CSS, images and enabled scripts, embedded data and local siblings under the file root. Choose `"none"` for inline content alone or `"all"` to allow cross-origin HTTP resources. |
| `timeout`       | 15,000 ms       | Per-request deadline including redirects and body reads.                                                                                                                                                  |
| `maxBytes`      | 8 MiB           | Response size limit after decompression.                                                                                                                                                                  |
| `maxAssets`     | 128             | Unique asset jobs per document, including stylesheet imports and inline SVG.                                                                                                                              |
| `maxAssetBytes` | 32 MiB          | Combined asset byte budget.                                                                                                                                                                               |

The loader follows up to ten redirects, processes up to six asset jobs at once and limits CSS import depth to eight. Each decoded image fits within 16,384 pixels per side and 16,777,216 pixels total. The combined image budget is 33,554,432 pixels. Failed assets are recorded in `page.errors`, and the page continues rendering.

Treat this as a document renderer inside your application’s trust boundary. Use a restricted transport and process-level isolation when accepting external URLs or untrusted markup. The subresource setting applies to styles, images and linked scripts. Top-level navigation and form destinations use the application’s transport.
