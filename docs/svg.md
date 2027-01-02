# SVG rendering

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/svg` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/svg/atlas.mjs`.

Build the atlas and save both formats. The [example](../examples/svg/atlas.mjs) turns [one drawing](../examples/svg/atlas.svg) into a 1440 × 1800 pixel PNG and a 540 × 675 point PDF.

## Choose an output

- [Parse the artwork](#drawing-api) once with `parseSVG`. Read its intrinsic size and viewBox, then choose a target width, height or pixel scale.
- Pass XML text, a file buffer, a `Uint8Array` slice or a response `ArrayBuffer` directly to `parseSVG`. The library and CLI read UTF-8 and byte-order-marked UTF-16 in either byte order.
- Reuse the same `fontData` buffer across previews and PDF output. The renderer shares the parsed typeface while the bytes match and picks up changes when the buffer is refilled.
- Draw directly into a Skia canvas or record a picture for repeated playback. Use `toImage` to inspect pixels and `toPNG` for encoded bytes.
- Print paths, text outlines and linear gradients as vectors with `toPDF`. For drawings with composited effects, set `rasterScale` to choose the image resolution.

## Work with existing SVG files

The [static SVG guide](#static-svg-support) covers path geometry, nested viewports, local references, gradients and CSS selectors. Use the [command line](#command-line) to inspect dimensions, render a thumbnail or print a page from a file or stream.

## Render your own files

To try both formats in the browser checkout, copy the [atlas drawing](../examples/svg/atlas.svg) to `poster.svg` in the repository root. Save the code as `render.mjs` there and run `node render.mjs`.

```ts
import { readFile, writeFile } from "node:fs/promises"
import { parseSVG } from "browser-typescript/svg"

const art = parseSVG(await readFile("poster.svg", "utf8"))
console.log(art.width, art.height, art.viewBox)
await writeFile("poster.png", art.toPNG({ width: 480, scale: 2 }))
await writeFile("poster.pdf", await art.toPDF({ fallback: "error" }))
```

The script prints the original size and viewBox, then writes `poster.png` and `poster.pdf`. The PNG is 960 pixels wide because `scale: 2` doubles the requested width of 480.

## Drawing API

`parseSVG(source)` and `new SVGDocument(source)` return a reusable document with read-only `width`, `height`, `viewBox` and `hasText`. Intrinsic dimensions use CSS pixels. A viewBox is a rectangle with left, top, right and bottom edges.

| Method                  | Result                                                                        |
| ----------------------- | ----------------------------------------------------------------------------- |
| `draw(canvas, options)` | Draw into a Skia drawing context and restore the caller's transform and clip. |
| `toPicture(options)`    | Record a reusable Skia Picture for playback or `PDFPage.drawPicture`.         |
| `toImage(options)`      | Return a Skia Image with `getPixel` and `readPixels` access.                  |
| `toPNG(options)`        | Encode the drawing as PNG bytes.                                              |
| `await toPDF(options)`  | Print one page at 96 CSS pixels per inch.                                     |

### Size the drawing

- Use the intrinsic size by default, or set `width` or `height` to keep the original aspect ratio.
- Set both dimensions to fit the viewBox according to the SVG’s `preserveAspectRatio` setting (`meet`, `slice` or `none`).
- Apply `scale` after sizing. Raster dimensions round to the nearest pixel.
- Supply a CSS `background` color for an opaque canvas.

### Choose fonts and PDF output

The default font is Liberation Sans Regular, distributed under the [SIL Open Font License](../fonts/OFL.txt). To choose another font, pass its TrueType, OpenType or WOFF bytes as a `Uint8Array` in `fontData`. The PDF stores the letters as outlines, so they keep their shape on other machines.

For PDF output, paths, solid fills, clamped linear gradient fills, glyph outlines, affine transforms and intersecting clips remain vector. The default `fallback: "raster"` composites effects such as group opacity and radial gradients into one image. Set `rasterScale` to control its resolution, `fallback: "error"` to require vector playback and `title` to set the document title.

## Command line

Use `svg-ts` or `svg-typescript` on the command line. In the last command, the first `-` reads SVG from standard input and the second writes PNG to standard output. Run `svg-ts --help` for all options.

```sh
svg-ts inspect examples/svg/atlas.svg
svg-ts render examples/svg/atlas.svg atlas.png --width 720 --scale 2
svg-ts print examples/svg/atlas.svg atlas.pdf --vector-only
cat examples/svg/atlas.svg | svg-ts render - - --format png > atlas.png
```

From the browser checkout, run `node dist/svg/cli.js inspect examples/svg/atlas.svg` to inspect the drawing before choosing an output width. Run `node dist/svg/cli.js --version` for the build number.

## Static SVG support

- [Viewports and transforms](https://www.w3.org/TR/SVG2/coords.html) include nested SVG elements, viewBox origins, alignment, percentages and common physical units.
- [Structure and reuse](https://www.w3.org/TR/SVG2/struct.html) include groups, definitions, local use and symbol instances, text anchors, styled spans, letter spacing and clipping paths.
- Paths support curves, elliptical arcs and even-odd fills. Rectangles, circles, ellipses, lines, polygons and polylines share fill, opacity, cap, join and dash handling.
- [Paint servers](https://www.w3.org/TR/SVG2/pservers.html) include linear and centered radial gradients, linked stops, spread modes, bounding-box coordinates and gradient transforms.
- The [style cascade](https://www.w3.org/TR/SVG2/styling.html) includes presentation attributes, inline declarations, inheritance, currentColor, embedded rules for type, class, ID, universal and root selectors, descendant and child combinators, selector lists and importance.

Use standalone XML with local fragment references and the static selectors above. For input that contains document type declarations, scripts, foreign objects or image elements, export a static copy with those parts removed. Supply external font bytes through `fontData`.

| Scope                         | Capacity                                                         |
| ----------------------------- | ---------------------------------------------------------------- |
| Document                      | 8 Mi characters, 25,000 elements and 128 levels of nesting       |
| Draw call                     | 100,000 visits, 500,000 path commands and 32,768 text characters |
| Raster output or PDF fallback | 16 megapixels each                                               |
