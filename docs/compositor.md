# Layer compositing

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/compositor` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/compositor/atlas.mjs`.

Build the harbor map and open `build/atlas.html`. Rotate the chart, select a site and adjust the survey overlay. Watch the intersection of the two corridors as you change the opacity.

## Work with layers

- [Build a scene](#build-a-scene) from nested rectangles, clips and transforms. Group opacity applies once across the combined drawing, including the overlap between children.
- Call `scene.hitTest(x, y)` to get the frontmost interactive item and the point in its local coordinates. Use `scene.hits(x, y)` to inspect every item at that point.
- Map points with `scene.world(id)` and measure the visible extent after clipping with `scene.bounds(id)`. [CSS transforms](#css-transforms) can use percentages relative to the layer’s own box.
- Position chart markers with expressions such as `rotate(calc(3 * 30deg))` and `scaleX(clamp(10%, 75%, 90%))`. The transform resolver evaluates `calc`, `min`, `max` and `clamp` for angles, lengths, percentages and numbers.

## Reuse the drawing

[Replay the commands](#draw-and-replay) through Canvas 2D, Skia or your own drawing target. The [map source](../examples/compositor/atlas.html) shows how to keep drawing and pointer selection in sync as the scene changes.

## Build a scene

Place a marker above a base rectangle, then check which layer covers `(100, 60)`. The first line of output starts with `marker`. The second gives the visible bounds of the group.

```ts
import { Matrix, Scene, resolveTransform } from "browser-typescript/compositor"

const tile = { x: 0, y: 0, width: 100, height: 40 }
const scene = new Scene([
  {
    id: "sheet",
    transform: Matrix.translate(40, 20),
    clip: { x: 0, y: 0, width: 180, height: 90 },
    children: [
      { id: "base", rect: tile, fill: "#bbded5" },
      {
        id: "marker",
        rect: tile,
        fill: "#b34426",
        transform: resolveTransform({ translate: "20% 50%", rotate: "8deg" }, tile),
        zIndex: 2,
        opacity: 0.75,
      },
    ],
  },
])

const hit = scene.hitTest(100, 60)
console.log(hit?.item.id, hit?.x, hit?.y)
console.log(scene.bounds("sheet"))
```

Each layer has a unique string `id`. Its `transform` maps local coordinates into its parent. The layer's `rect`, rectangular `clip` and children all use that local space.

A layer with just children acts as a group. Add a rectangle to give it a fill, a custom drawing area or a hit region. Moving the rectangle leaves the children’s coordinate origin in place.

- A parent draws its own rectangle first. Siblings draw in ascending `zIndex` order with ties in input order. A subtree stays together in its parent's stack.
- An `opacity` from 0 to 1 applies to the whole group. Nested opacities multiply. Transparent, singular, empty and fully clipped geometry contributes zero visible area.
- `scene.world(id)` returns the composed matrix. `scene.bounds(id?)` returns the visible extent of a subtree or the scene, or `null` for an empty result. Clips intersect as convex polygons before bounds are computed.
- `scene.hitTest(x, y)` returns the top interactive item and its local point, or `null`. Iterate `scene.hits(x, y)` for all hits from front to back. Hit regions include the local top and left edges and extend up to the right and bottom edges. Set `interactive: false` to let events pass through a decorative rectangle.
- `scene.paintOrder` contains visible rectangles in draw order. A draw item's `bounds` covers its own clipped geometry and its `opacity` is the effective opacity for inspection.

Each scene captures the transforms, geometry, draw order and commands for one layout. The `data` field keeps a reference to your payload. Build a new scene when the layout changes. You can nest layers up to 512 levels deep.

## Draw and replay

Supply an existing Canvas 2D context and a factory for fresh transparent surfaces. Each active translucent group uses one same-size surface. The factory gives the caller control over pixel budgets. The adapter honors the incoming transform and restores drawing state on return. Start a fresh path after replay when drawing additional paths.

```ts
import { canvasTarget } from "browser-typescript/compositor"

const context = document.querySelector("canvas")!.getContext("2d")!
scene.replay(
  canvasTarget(context, (width, height) => {
    const surface = document.createElement("canvas")
    surface.width = width
    surface.height = height
    return surface.getContext("2d")!
  }),
)
```

A third argument to `canvasTarget` receives the active drawing context and item after each fill. Keep custom ink within the declared rectangle so bounds and picking match the drawing.

Pass the matrix constructor from `browser-typescript/skia` to the Skia adapter. The same adapter accepts a picture recorder. Its optional third argument receives the draw item for custom path or image commands.

```ts
import { Matrix as SkMatrix, Surface } from "browser-typescript/skia"
import { skiaTarget } from "browser-typescript/compositor"

const surface = new Surface(320, 180)
scene.replay(skiaTarget(surface.getCanvas(), SkMatrix))
const png = surface.encodeToBytes()
```

For other backends, implement `RenderTarget` and call `replay(scene.commands, target)`. Each `push(matrix, opacity, clip)` enters a local space, each `draw(item)` paints local content, and `pop()` composites the group and restores its parent. Replay closes open groups even when a draw raises an exception. You can reuse the command list across frames.

## CSS transforms

`resolveTransform(style, box, resolveLength?)` accepts resolved CSS property strings and an untransformed reference rectangle. The result maps points expressed in the same coordinate system as the rectangle. Supply a document-space border box for HTML geometry or a local rectangle for a layer.

The resolver follows [CSS transform composition](https://www.w3.org/TR/css-transforms-1/#transform-rendering) and the [individual transform order](https://www.w3.org/TR/css-transforms-2/#individual-transforms). It combines `translate`, `rotate`, `scale`, then `transform` around `transform-origin`, which defaults to the center. It accepts 2D matrix, translate, rotate, scale and skew functions, axis variants and planar forms of 3D functions. Percentages use the corresponding reference dimension. Angles accept deg, grad, rad and turn.

Absolute lengths, percentages and length expressions using `calc`, `min`, `max` and `clamp` work directly. A custom length resolver handles all lengths, including font-relative units and viewport measurements. Use `NaN` to signal an unresolved length. `resolveTransform` returns a matrix for a valid planar transform and `undefined` otherwise. An explicit zero transform produces an identity matrix.

`new Matrix(a, b, c, d, e, f)` uses Canvas coefficients. `Matrix.identity`, `translate`, `rotate`, `scale` and `skew` construct immutable transforms. Angles use degrees. `A.concat(B)` means A × B, so B acts first on a point. Use `around(x, y)` for a pivot, `mapPoint(x, y)` for one point and `mapRect(rect)` for a bounding rectangle. `inverse()` returns the finite inverse when one exists and `null` otherwise.

## Check the hit area

Rotate the harbor, then select the same numbered site again. The picked layer should follow the artwork. To inspect motion at a precise time, [sample a CSS animation](web-animations.md) before applying its transform to a layer.
