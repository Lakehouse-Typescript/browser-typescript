# Text layout

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/text-layout` from the browser package. Run `npm run test:text-layout:harfbuzz` to compare shaping results with HarfBuzz.

[Build the package](#quick-start) and run `npm test` to exercise the [multilingual examples](../test/text-layout/text-layout.test.mjs). The [bundled fonts](../test/text-layout/fonts/) cover Latin, Arabic, Hebrew and Devanagari text.

## Measure and shape text

- Use `measure` for a line’s advance and `metrics` for ascent, descent and line gap. `shape` returns positioned glyphs in visual order with source ranges for the original text.
- Choose a preferred font and apply fallback to complete graphemes. Adjust kerning, ligatures, letter spacing or word spacing for the selected style.
- [Wrap a paragraph](#measurements-and-wrapping) at words, grapheme boundaries or explicit line breaks. Each line carries its own baseline, width and horizontal offset.
- Use a zero-width space (`\u200b`) to allow a word break or a word joiner (`\u2060`) to prevent one. Invisible controls stay with nearby text in narrow columns and keep their original source offsets.
- Insert a soft hyphen (`\u00ad`) to offer a break inside a long label. A line ending at that break includes the visible hyphen in its glyphs and width. Its text and offsets preserve the source.
- Reuse a `TextLayout` instance across chart panels and print previews. It keeps a bounded set of recently shaped labels and gives each caller independent glyph positions.

## Draw the same layout twice

[Trace a paragraph](#paint-a-paragraph) into Canvas 2D or a Skia path, or draw the shaped runs directly onto a Skia surface. The [HarfBuzz comparison](../scripts/text-layout/harfbuzz.mjs) checks glyph positions, advances and IDs across four writing systems.

## Quick start

From the built browser checkout, save the following as `layout.mjs` and run `node layout.mjs`. The two test fonts cover the English and Arabic parts of the greeting.

```ts
import { readFileSync } from "node:fs"
import { TextLayout } from "browser-typescript/text-layout"

const layout = new TextLayout([
  { id: "latin", data: readFileSync("test/text-layout/fonts/NotoSans-Regular.ttf") },
  { id: "arabic", data: readFileSync("test/text-layout/fonts/NotoSansArabic-Regular.ttf") },
])
const style = { fontSize: 24 }
const width = layout.measure("Welcome", style)
const runs = layout.shape("Welcome مرحبا", style)
const paragraph = layout.layout("Welcome مرحبا\nA second line", {
  ...style,
  width: 280,
  lineHeight: 36,
  align: "start",
})

console.log(
  width.toFixed(2),
  runs.map((run) => run.fontId),
  paragraph.lines.length,
)
```

You’ll see `103.58`, `[ 'latin', 'arabic' ]` and `2`. Those are the width of `Welcome` in pixels, the fonts used for the bilingual greeting and the number of lines in the paragraph.

## Choose a font

- Give each font a unique `id` and supply its bytes as a `Uint8Array` or `ArrayBuffer`. In a browser, use `await response.arrayBuffer()`.
- Use `postscriptName` to select a face from a collection. The first registered face is the default. Set `fontId` to prefer another face for a call.
- To restrict a font to selected characters, set inclusive code-point pairs in `unicodeRanges`. For example, `[[0x41, 0x5a], [0x61, 0x7a]]` selects the basic Latin letters. The default uses the full character map.

The library picks the first registered font that covers the whole grapheme. If the character is outside all the available maps, the chosen font supplies its placeholder glyph.

## Paint a paragraph

Start with `layout` and `paragraph` from the quick start and a Canvas 2D context called `context`. The following loop places the paragraph 12 pixels from the left and 8 from the top. Each line’s `baseline` is measured down from the paragraph top, in both Canvas 2D and Skia.

```ts
context.beginPath()
for (const line of paragraph.lines) {
  layout.tracePath(line.runs, context, 12 + line.x, 8 + line.baseline)
}
context.fillStyle = "#143a65"
context.fill()
```

`tracePath` appends outlines to an existing Canvas 2D context, `Path2D`, or Skia `Path`. You choose the fill, stroke and transform. Use `browser-typescript/skia` to draw the same lines directly on a canvas or picture recorder.

```ts
import { Surface } from "browser-typescript/skia"

const surface = new Surface(310, 140)
for (const line of paragraph.lines) {
  surface.getCanvas().drawShapedText(layout, line.runs, line.x + 12, line.baseline + 8, {
    color: "#143a65",
    antiAlias: true,
  })
}
const png = surface.encodeToBytes()
```

## Measurements and wrapping

- `metrics(style)` returns the preferred face's ascent, descent and line gap in pixels. Ascent and descent are positive distances from the baseline.
- `measure(text, style)` returns the horizontal advance of a single line. `shape(text, style)` returns the same line as visually ordered runs. Both map line separators and tabs to spaces.
- Each run has its font ID, size, direction, x origin, width, metrics, positioned glyphs and a logical source range. Each glyph has an ID, an x/y offset relative to the run baseline, and an advance. Text offsets are UTF-16 indices with an exclusive end.
- `direction` supports `auto` (default), `ltr` and `rtl`. `features` accepts OpenType tags such as `{ kern: false }`. Use `language` for an OpenType language system tag. `letterSpacing` and `wordSpacing` are pixel adjustments. Letter spacing includes the last grapheme.
- `breakPoints(text)` returns Unicode line-break opportunities, including the end of a nonempty string. `layout(text, options)` respects explicit line breaks, including empty lines, and shapes each wrapped line with its paragraph’s bidirectional levels.
- Set `width` to constrain wrapping. The default `wrap: "word"` keeps whole words together, allowing a word wider than the limit to occupy its own line. Choose `"grapheme"` for narrow columns or `"none"` for explicit line breaks only. The line’s source range covers its visible text, with soft-wrap spaces consumed between lines.
- `align` accepts `start`, `end`, `left`, `right` or `center`. The result reports the widest line advance and total paragraph height. `lineHeight` controls the line advance. The default uses the participating fonts’ metrics.

## Check a label at two widths

Measure the same paragraph at full and half width with the same font. Compare the line breaks, then pass the measured lines to [CSS Fragmentation](css-fragmentation.md) to see how they fit into columns.
