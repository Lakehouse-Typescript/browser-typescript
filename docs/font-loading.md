# Font loading

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/font-loading` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/font-loading/specimen.mjs`.

Build a type specimen and open `build/specimen.html`. The [specimen code](../examples/font-loading/specimen.mjs) takes three faces from [one stylesheet](../examples/font-loading/faces.css) and embeds them in a portable HTML file.

## Choose a face

- [Read a stylesheet](#load-a-stylesheet) with `parseFontFaces`. Resolve relative sources against the stylesheet URL and retain the order of each rule’s candidates.
- Match a family by stretch, slant and weight. Supply sample text to select the relevant Unicode ranges, or a predicate to choose active media conditions.
- Set a width range with `font-width: 70% 90%` or `font-stretch: 70% 90%`. Both include `semi-condensed` at 87.5%. Matching uses the nearest edge for requests outside the range and follows the CSS search direction around 100%.
- Decode TrueType, OpenType, WOFF and WOFF2 data with `decodeFont`. Read the family and PostScript names, units per em and decoded bytes for the selected face.

## Manage a catalog

Use [catalog status and matching](#selection-and-lifecycle) to check a face before drawing. The catalog shares downloads for matching URLs. Your application controls the source callbacks, concurrency, cancellation and decoded-byte budget.

## Load a stylesheet

Save this as `heading.mjs` in the repository root after the quick start. It asks for bold italic Atlas at 48px to render “Field guide”.

```ts
import { readFile } from "node:fs/promises"
import { FontCatalog, parseFontFaces } from "browser-typescript/font-loading"

const sheet = new URL("./examples/font-loading/faces.css", import.meta.url)
const css = await readFile(sheet, "utf8")
const rules = parseFontFaces(css, { baseURL: sheet.href })
const fonts = new FontCatalog(rules, {
  fetch: (url) => readFile(new URL(url)),
})

await fonts.ready
const [heading] = await fonts.load("italic 700 48px Atlas", "Field guide")
console.log(heading.font?.postscriptName, heading.font?.data.byteLength)
```

Run `node heading.mjs` to see which font matched. It prints `LiberationSerif-BoldItalic` and the decoded size in bytes.

This loader reads trusted local files. For a web page, supply a `fetch(url, signal)` callback that checks origins and redirects, enforces timeouts and transfer limits, and returns a `Uint8Array`. Use `local(name)` to offer fonts already on the device. The loader tries sources in CSS order until one loads.

## Selection and lifecycle

- `parseFontFaces(css, options)` reads family, weight, slant, stretch, display, Unicode ranges and source order. It keeps each rule’s `@media` and `@supports` conditions. For combined stylesheets, pass a base URL or a function that resolves one from the rule’s source offset.
- `new FontCatalog(rules, options)` loads several sources at a time and shares requests for identical URLs. The catalog moves from `loading` to `loaded` when all attempts finish. Check each face’s `status` and the catalog’s `errors` for details. Pass an `AbortSignal` to cancel.
- `match(query, text?, include?)` selects faces by family, stretch, slant and weight. Pass CSS shorthand or an object such as `{ families: ["Atlas", "serif"], weight: 500 }`. The optional predicate filters by active media conditions. Omit `text` to get all applicable Unicode subsets in priority order.
- `check(cssFont, text)` returns `true` when every matching face has loaded, including when zero rules match.
- `load(cssFont, text)` returns matching faces once loading finishes. If a face exhausts its sources, catch the `NetworkError` rejection to choose a fallback. Both `check` and `load` default to a single space for `text`, following the [CSS Font Loading API](https://www.w3.org/TR/css-font-loading-3/).
- `decodeFont(bytes)` validates a single TrueType or OpenType face and expands WOFF or WOFF2 containers. It returns the original format, family and PostScript names, units per em and a separate copy of the sfnt bytes.

Matching follows [CSS Fonts](https://www.w3.org/TR/css-fonts-4/#font-matching-algorithm). For weight 400, the catalog tries weights 400–500 before lighter faces. It uses range descriptors to choose a face and leaves the original variation settings for your shaping engine.

By default the parser accepts 128 rules and 32 sources per rule. The catalog loads four sources at a time and allows 16 MiB per font and 32 MiB of decoded data in total. Set `limit` when parsing and `concurrency`, `maxFontBytes` or `maxDecodedBytes` when creating the catalog.

## Measure the selected face

Use the same text for regular and bold in the specimen. Pass each selected font to [Text Layout](text-layout.md) and compare the widths before deciding where to wrap a label.
