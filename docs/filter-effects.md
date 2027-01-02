# Filter effects

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/filter-effects` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/filter-effects/filters.mjs`.

Run the lighthouse demo. Compare the original, sepia, hue-rotated and grayscale scenes in `build/filters.png`. The [example](../examples/filter-effects/filters.mjs) draws each shadow from the same alpha mask.

## Choose an effect

- [Filter an image](#filter-an-image) with `applyFilter` for a single transformation or `parseFilter` to reuse a chain across frames.
- Combine [CSS functions](#css-functions) in declaration order. Put `grayscale(1)` before `drop-shadow(1px 0 blue)` to keep the shadow blue. Reverse the order to turn both the artwork and its shadow gray.
- Pass a color and a length resolver to match the surrounding document’s `currentColor` and relative units.

## Keep the edges visible

Use `program.outsets` to [plan transparent padding](#edges-and-precision) at scale 1. For a high-resolution preview, use `program.pixelOutsets(scale)` and pass the same scale to `apply` or `applyInPlace`. The margins include the full reach of each fractional shadow in output pixels.

Modern shadow colors accept both `hsl(210 100 50 / 50%)` and `hsl(210 100% 50% / 50%)`. Reuse the program across frames to share the channel lookup table for brightness, contrast and inversion.

## Filter an image

Give a red pixel a blue shadow, then convert both pixels to grayscale.

```ts
import { applyFilter, parseFilter } from "browser-typescript/filter-effects"

const source = {
  width: 2,
  height: 1,
  data: new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]),
}

const effect = parseFilter("drop-shadow(1px 0 blue) grayscale(1)")
const result = effect.apply(source)
// [54, 54, 54, 255, 18, 18, 18, 255]

const lighter = applyFilter(result, "brightness(125%)")
```

Filters run from left to right. Here `grayscale(1)` affects both the red pixel and its shadow. Move it before `drop-shadow()` to keep the shadow blue.

- `applyFilter(image, filter, scale = 1)` accepts a CSS string or a compiled `FilterProgram`.
- `parseFilter(css, context?)` and `new FilterProgram(css, context?)` produce a reusable program with immutable `operations` and `outsets`.
- `program.apply(image, scale = 1)` returns a fresh `PixelImage` with the input dimensions and a `Uint8ClampedArray`.
- `program.applyInPlace(image, scale = 1)` writes back to the same clamped array and returns the provided image. An `ImageData` object from Canvas 2D fits this interface directly.

A `PixelSource` has integer `width` and `height` values and a `Uint8Array` or `Uint8ClampedArray` of pixel data. Store four bytes per pixel in RGBA order, left to right and top to bottom.

Set `scale` to the number of image pixels per CSS pixel. It must be positive. At scale 2, `blur(2px)` has a standard deviation of four image pixels.

## CSS functions

The parser follows the function syntax in [Filter Effects Module Level 1](https://www.w3.org/TR/filter-effects-1/). Use `none` to keep the original pixels.

| Function                                  | Arguments                                                    | Example                                        |
| ----------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------- |
| `brightness`, `contrast`, `saturate`      | Nonnegative number or percentage                             | `contrast(125%)`                               |
| `grayscale`, `invert`, `opacity`, `sepia` | Amount capped at one                                         | `invert(.2) opacity(65%)`                      |
| `hue-rotate`                              | Angle in degrees, radians, gradians or turns                 | `hue-rotate(-.25turn)`                         |
| `blur`                                    | Nonnegative standard deviation                               | `blur(2.5px)`                                  |
| `drop-shadow`                             | Horizontal and vertical offsets with optional blur and color | `drop-shadow(4px 2px 3px rgb(15 40 70 / 50%))` |

Color and opacity functions default to one. Empty `blur()` and `hue-rotate()` use zero.

Shadows accept named colors, hex, RGB, HSL, `transparent` and `currentColor`. Set `currentColor` in the context to override the default black. The parser resolves absolute CSS lengths directly. Use a `length` callback for document-specific units and expressions.

```ts
const shadow = parseFilter("drop-shadow(1em 0 2px)", {
  currentColor: "#204355",
  length: (token) => (token === "1em" ? 16 : NaN),
})
// shadow.outsets is { left: 0, right: 22, top: 6, bottom: 6 }
```

Chain up to 256 CSS functions. The parser reports malformed declarations and `url()` references with `SyntaxError`.

## Edges and precision

The output keeps the input dimensions. To show the full shadow, place your artwork on a transparent background and add `Math.ceil(program.outsets[side] * scale)` pixels of padding on each side.

The filter keeps intermediate pixels that a later effect can bring back into view. The source and each intermediate image can hold up to 32 Mi pixels. Dimensions, workspace sizes and scales outside the supported range raise `RangeError`.

Adjacent color operations run in one pass with clamping after each function. Blur uses three separable sliding box convolutions to approximate a Gaussian with transparent edges. Premultiplied color keeps translucent edges clean. Shadows use bilinear sampling for fractional offsets.

## Check the order of filters

Render the same lighthouse with brightness applied before contrast, then reverse the two filters. Compare the highlight colors in both images. The [pixel exchange example](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs/blob/main/docs/guides/independent-packages.md#exchange-rgba-frames) shows how to pass the RGBA buffer between tools.
