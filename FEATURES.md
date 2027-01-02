# Browser TypeScript feature guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Guide](GUIDE.md)

[Pages and navigation](#pages-and-navigation) · [Page scripts](#page-scripts) · [Inspect and interact](#inspect-and-interact) · [Screenshot output](#screenshot-output) · [Canvas, text and print](#canvas-text-and-print) · [Transforms, SVG and animation](#transforms-svg-and-animation) · [Filters, web fonts and fragmentation](#filters-web-fonts-and-fragmentation) · [Rendering scope](#rendering-scope) · [Loading and limits](#loading-and-limits)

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

The latest navigation wins. Use `page.stop()` or pass an `AbortSignal` in `{ signal }` to interrupt a request. The previous page stays active until the new load succeeds. HTTP error pages render with their response status.

## Page scripts

Enable `javaScript: true` for classic scripts, HTML event handlers and `page.evaluate(source)`. The [page script example](GUIDE.md#run-page-scripts) shows a click handler and a promise. The default mode leaves page scripts inert and skips linked script requests.

- **Execution** starts on the fully parsed document after asset loading. Inline and external classic scripts run in source order, with external `defer` scripts last. `async` sources use the same deterministic order as ordinary scripts. The runtime dispatches readiness and load events. Modules, dynamic script loading and incremental parsing are outside this subset.
- **DOM access** includes queries, node creation and edits, attributes, classes, datasets, inline and computed styles, form values, rectangles, hit testing, media queries, scrolling and event listeners. Use the host page API for navigation, submission and asset refresh. The guest receives browser-facing operations through a data bridge. The host retains control of filesystem access and network requests.
- **Web Storage** provides `localStorage` per browser and origin and `sessionStorage` per tab and origin. Both support named properties, methods and key enumeration on HTTP and HTTPS pages. Each in-memory area holds up to 5,000,000 UTF-16 code units across keys and values. A standalone page owns both stores. See [state across reloads](GUIDE.md#keep-state-across-reloads).
- **Scheduling** includes promises, microtasks, timers and animation frame callbacks. Navigation pauses the old document’s timers, and history restoration resumes them. Closing the document releases its runtime. Pending evaluations reject when their document becomes inactive.
- **Limits** default to `javaScript: { timeoutMs: 1000, memoryLimitBytes: 33554432 }`. The timeout applies per script, evaluation or event turn and to pending evaluation promises. The heap budget applies to QuickJS per document. DOM work, image decoding and other host allocations use host resources. Use a restricted transport and process isolation for untrusted inputs.
- **Capacity** includes up to 256 startup scripts, 256 concurrent timers and frame callbacks, 2,048 animation handles, 4,096 listener registrations and 50,000 distinct node handles per document lifetime. Each turn has a budget of 40,000 bridge messages and 8 MiB of serialized data. Diagnostics retain the first 100 script errors and the latest 100 console messages.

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
| `page.hitTestAll(x, y)`                                | [Elements at a viewport point](GUIDE.md#check-what-covers-a-button) in front-to-back order, or `[]` outside the viewport.       |
| `page.fill(target, value)`                             | Edit an input or textarea, or choose an enabled select option by value.                                                         |
| `await page.click(target)`, `await page.clickAt(x, y)` | Dispatch a click, toggle controls or follow a link.                                                                             |
| `await page.submit(target)`                            | Validate and submit a form using GET or URL-encoded POST.                                                                       |

A target can be a CSS selector or a connected element from the current document. Click and submit resolve with a navigation result when they open a document or follow a fragment, and `null` for a local action. DOM listeners can cancel a default action with `preventDefault()`. Links open in the active tab.

### Mutations and coordinates

Update text, attributes, inline declarations, style element text or control values through the DOM. The next layout read reflects those edits. Call `await page.refreshAssets()` after changing an image, SVG or stylesheet source.

`page.resize({ width, height })` recalculates media queries and layout. Observe changes through `window.matchMedia` and the window’s `resize` event. `page.scrollTo(x, y)` clamps offsets to the document. `page.scrollIntoView(target)` moves a target into view. Read `page.viewport`, `page.documentSize` and `page.scrollPosition` for the current dimensions and offsets.

All measurements use CSS pixels. DOM `getBoundingClientRect()`, `getClientRects()`, `document.elementFromPoint()` and `document.elementsFromPoint()` use viewport coordinates. Add the scroll offsets to convert viewport points to document points.

The host DOM and page scripts expose `clientWidth` and `clientHeight` for the untransformed padding box, rounded to whole CSS pixels. `clientLeft` and `clientTop` report the border insets. The viewport dimensions come from the document element in standards mode and the body in quirks mode. The renderer uses the full viewport width and height for layout.

Screenshots, hit testing and paint inspection share stacking order. A positioned ancestor with `z-index: auto` lets a child compete with outside layers. Use `z-index: 0` on a positioned ancestor or `isolation: isolate` to keep the child inside its own group. Negative layers stay above their stacking context’s background and can appear behind intervening ancestors.

## Screenshot output

`page.captureFrame(options)` takes the same options as `page.screenshot()` and returns a `PixelFrame` with `width`, `height` and `data`. The dimensions are in output pixels. Each row contains `width * 4` bytes in red, green, blue, alpha order, starting at the top left. The `Uint8ClampedArray` holds straight-alpha values and belongs to the caller. Transfer its buffer to a worker or [stream frames to FFmpeg](examples/video.mjs).

`page.screenshot({ fullPage, scale, background, renderer, time })` returns a PNG as a `Uint8Array`. The default captures the viewport at scale 1 over white. Use `background: "transparent"` for an alpha canvas, `scale: 2` for double pixel density or `fullPage: true` for the whole scrollable document. Full-page capture preserves the layout viewport and positions fixed boxes at the top of the image.

[Choose a renderer](GUIDE.md#choose-a-renderer) to switch between native canvas and the included Skia CPU rasterizer. The maximum output is 32,768 pixels on either axis and 33,554,432 pixels in total. The engine draws with Liberation Sans, Serif and Mono in regular, bold, italic and bold italic. Font aliases map common Arial, Helvetica, Times, Georgia and Courier stacks to the bundled faces. The default native text path can use platform fallback.

Each active layout can retain one encoded capture of up to 1 MiB. Repeating an unchanged capture returns an independent copy. Scroll, scale, background, renderer, document changes and live canvas draws participate in capture reuse. Text measurements use bounded per-font caches, and a repeated search returns fresh result objects.

## Canvas, text and print

[Use the rendering modules](GUIDE.md#use-the-rendering-modules) and choose the features for each page.

- **Canvas 2D** supports paths, fills, strokes, gradients, patterns, transforms, clipping, text, image copies and pixel access. Host code can use `toBlob()` and `toDataURL()` for PNG export. Page scripts can use `toDataURL()`. Each canvas supports up to 32,768 pixels per side and 33,554,432 pixels total. The document budget is 67,108,864 pixels. Script pixel transfers allow up to 262,144 pixels at a time.
- **Text layout** supports OpenType shaping, kerning, bidirectional runs, Unicode break opportunities and local fallback fonts. The same outlines drive the native and TypeScript PNG paths.
- **PDF** supports print and screen media, selectable text, subset fonts, vector shapes and gradients, embedded images, internal destinations and web links. Fixed paper sizes use width fitting and vertical page breaks. The PDF painter uses vector shadow silhouettes and per-operation opacity.

## Transforms, SVG and animation

[Enable graphics](GUIDE.md#capture-an-animation) as a group or select individual features.

- **Compositor** resolves nested translations, rotations, scales, skews, 2D matrices and transform origins in CSS pixels. Client rectangles describe the enclosing axis-aligned bounds. Hit testing maps a point into the local box and checks its rounded clips. Offset dimensions keep their original layout sizes.
- **SVG** draws self-contained paths, shapes, text outlines, gradients, groups, local references and clipping paths. Inline paint attributes and sampled CSS fills and strokes update with the page. Each SVG participates in HTML hit testing as one replaced element. The loader retains validated vector artwork. Native PNG capture and Canvas 2D request pixels on demand at the required size. Skia and PDF replay the drawing, with a bounded raster fallback for complex PDF effects.
- **Animation** samples CSS keyframes and script-created replacement effects on a document clock. Timing includes delays, easing, steps, iteration counts, direction, fill modes and playback rate. Samples can affect layout, color, opacity and transforms. Each seek delivers one frame of callbacks. Print and screen share the selected time.

## Filters, web fonts and fragmentation

[Print the coastal journal](GUIDE.md#print-a-coastal-journal) to see the three features together.

- **CSS filters** apply `blur`, `brightness`, `contrast`, `drop-shadow`, `grayscale`, `hue-rotate`, `invert`, `opacity`, `saturate` and `sepia` in order. The painter groups the element with its descendants and applies opacity after filtering. Each group supports up to 16 Mi pixels, with 32 Mi pixels across active groups. PDF embeds each filtered group as an image and retains link targets. Other text and vector artwork use their usual PDF paths. Canvas 2D also accepts filter functions through `ctx.filter` with its optional filter dependency installed.
- **Web fonts** resolve TTF, OTF, WOFF and WOFF2 sources against the originating stylesheet, including imports and redirects. The loader considers family, style, weight, stretch, Unicode ranges and active media. Variable fonts use their original axis settings. The read-only `document.fonts` view provides iteration, `ready`, `check()` and `load()` after asset collection. The browser collects up to 128 rules and 32 sources per rule with four concurrent loads. Decoding supports 16 MiB per font and 32 MiB per document, subject to the page asset budget.
- **Columns and pagination** support `column-count`, `column-width`, gaps, rules, balanced or sequential fill, right-to-left placement and full-width spans. Use `getClientRects()` to read each fragment. Fixed paper honors forced breaks, left and right sheets, keep preferences, widows and orphans. Line minima default to two. Larger objects can continue across fixed sheets. The browser allows up to 4,096 columns per set and 1,000 sheets per PDF.

## Rendering scope

- **CSS** covers inline, embedded, linked and imported styles, selector specificity, important declarations, source order, inheritance, custom properties, nested rules, nested cascade layers and common feature and viewport queries. Lengths include percentages, font and viewport units, absolute units and CSS math.
- **Flow** covers horizontal block and inline layout, box sizing, min/max dimensions, centered blocks, adjoining margins, text wrapping, preformatted text, simple lists and relative, absolute, fixed and sticky positioning. Shrink-to-fit boxes respect unbreakable text and the available space between insets. CSS translations support `translate`, `translateX`, `translateY` and zero-depth `translate3d` with lengths and percentages.
- **Sticky positioning** follows viewport scrolling on both axes, including nested sticky boxes, flex items and grid items. Containing blocks constrain travel and overflow ancestors establish local scrollports. Viewport paint, text positions, client rectangles and hit tests move together. Full-page captures start at the scroll origin and PDF uses normal flow.
- **Flex** covers rows, columns, reverse directions, order, gaps, wrapping, growth, shrinking, automatic margins and common alignment modes.
- **Grid** covers explicit columns and rows, automatic row flow, line numbers, spans, fixed and fractional tracks, repeat, auto-fit, auto-fill and common minmax patterns.
- **Tables** cover row groups, column sizing, cell padding, spacing, column spans and captions.
- **Painting** covers backgrounds, linear gradients, borders, rounded corners, overflow clips, shadows, opacity groups, text decorations, raster images, self-contained SVG, object fitting and common form controls.

The comparison fixtures cover horizontal layout, static painting and five sampled frames of a moving scene. The rendering suite adds multilingual text, interactive charts and paginated print. Glyph edges can vary with the rasterizer.

## Loading and limits

The loader accepts HTTP, HTTPS, data URLs and explicitly rooted local files. It displays HTML, XHTML, plain text, JSON and supported images. The CLI uses the input file’s real parent directory as its local root. For library use, set `fileRoot` and pass a file URL to `goto`. Local paths are checked after symbolic link resolution.

| Option          | Default         | Purpose                                                                                                                                                                                                                      |
| --------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch`         | Node.js fetch   | Inject an HTTP transport. The loader passes a URL and request options including manual redirects and a signal.                                                                                                               |
| `subresources`  | `"same-origin"` | Allow same-origin linked CSS, images, enabled web fonts and enabled scripts, embedded data and local siblings under the file root. Choose `"none"` for inline content alone or `"all"` to allow cross-origin HTTP resources. |
| `timeout`       | 15,000 ms       | Per-request deadline including redirects and body reads.                                                                                                                                                                     |
| `maxBytes`      | 8 MiB           | Response size limit after decompression.                                                                                                                                                                                     |
| `maxAssets`     | 128             | Unique asset jobs per document, including stylesheet imports and inline SVG.                                                                                                                                                 |
| `maxAssetBytes` | 32 MiB          | Combined asset byte budget.                                                                                                                                                                                                  |

The loader follows up to ten redirects, processes up to six asset jobs at once and limits CSS import depth to eight. Each decoded image fits within 16,384 pixels per side and 16,777,216 pixels total. The combined image budget is 33,554,432 pixels. Rendering continues as `page.errors` collects asset load errors.

Treat this as a document renderer inside your application’s trust boundary. Use a restricted transport and process-level isolation when accepting external URLs or untrusted markup. The subresource setting applies to styles, images and linked scripts. Top-level navigation and form destinations use the application’s transport.
