# Web animations

[Browser](../README.md) · [Rendering modules](../README.md#rendering-modules) · [Install from source](../README.md#install-from-source)

Import `browser-typescript/web-animations` from the browser package. Run `npm run build` in the browser checkout, then try `node examples/web-animations/timeline.mjs`.

Run the beacon demo. The [timeline example](../examples/web-animations/timeline.mjs) samples nine points in a two-second trip. Compare the positions at 500 ms and 1,500 ms to see the beacon pass the same point in opposite directions.

## Set the timing

- [Read CSS keyframes](#read-css-keyframes) and animation shorthand, or supply keyframe arrays directly. Choose easing for the whole iteration or for an individual segment.
- [Control the timeline](#timeline-and-effects) with `seek` and `advance`. Pause, reverse or resume one animation while the rest of the timeline moves.
- Inspect progress and iteration with `getComputedTiming()`. Update the timing or keyframes while retaining the current animation handle.

## Sample a frame

Read one effect with `animation.sample()` or combine effects for a target with `clock.sample()`. The [style guide](#style-values) describes how to resolve variables, interpolate colors and transforms, and supply dimensions for percentage translations.

## Control the clock

Pause the badge halfway through its animation. Advancing the clock by 300 ms leaves the badge at 500 ms. Reverse playback and advance another 100 ms to bring it back to 400 ms.

```ts
import { Timeline } from "browser-typescript/web-animations"

const clock = new Timeline<string>()
const badge = clock.animate(
  "badge",
  { opacity: [0, 1], transform: ["translateX(0px)", "translateX(160px)"] },
  { duration: 1000, fill: "both" },
)

clock.seek(500)
console.log(badge.sample()) // { opacity: "0.5", transform: "translateX(80px)" }

badge.pause()
clock.advance(300)
console.log(badge.currentTime) // 500
badge.reverse()
clock.advance(100)
console.log(badge.currentTime) // 400
```

## Read CSS keyframes

Read a CSS rule with `parseKeyframes` and its animation shorthand with `parseAnimations`. At 500 ms, the marker reaches the middle keyframe at `20px`.

```js
import { Timeline, parseAnimations, parseKeyframes } from "browser-typescript/web-animations"

const rules = parseKeyframes(`
  @keyframes rise {
    from { top: 80px }
    50%  { top: 20px; animation-timing-function: ease-out }
    to   { top: 0px }
  }
`)
const [options] = parseAnimations("rise 1s linear 2 alternate both")
const clock = new Timeline()
const animation = clock.animate("marker", rules.get(options.animationName), options)
clock.seek(500)
console.log(animation.sample().top) // 20px
```

- `parseKeyframes` collects named rules and merges repeated offsets in source order. Pass `media` and `supports` callbacks to select conditional rules for a viewport.
- `parseAnimations` accepts a shorthand string or computed CSS longhands. It resolves repeated timing lists and returns one options object per named animation.

CSS timing functions apply between keyframes. In the TypeScript API, set `easing` on the animation for a whole iteration or on a keyframe for just the segment that follows it.

## Timeline and effects

All durations and times are in milliseconds. The optional callback passed to `new Timeline(onChange)` runs synchronously when the clock, playback state or an effect changes.

| Operation                                                        | Result                                                                                                                       |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `clock.seek(ms)`, `clock.advance(delta)`                         | Set the absolute document time or move it by a signed interval. Seeking backward can revisit a completed animation.          |
| `clock.animate(target, frames, options)`                         | Create a running animation with an array of keyframes or property-indexed arrays. A number sets the duration.                |
| `animation.play()`, `pause()`, `seek(ms)`, `reverse()`           | Control one animation's local clock. A paused animation holds its time as the timeline moves.                                |
| `animation.finish()`, `cancel()`                                 | Move to the playback endpoint or remove the effect. A saved handle can play again.                                           |
| `animation.effect.getComputedTiming()`                           | Read progress, iteration, active duration, end time and local time. Progress is `null` outside the configured fill interval. |
| `animation.effect.updateTiming(options)`, `setKeyframes(frames)` | Replace timing fields or the keyframe sequence while retaining the handle and clock.                                         |
| `clock.getAnimations(target?)`                                   | Read current effects and finished effects with fill, optionally filtered by target.                                          |
| `clock.sample(target, base, context)`                            | Return a fresh style with replacement effects applied in creation order.                                                     |
| `animation.sample(base, context)`                                | Read only the animated properties of one effect.                                                                             |

Timing options include `delay`, `endDelay`, `duration`, `iterations` (including fractions and `Infinity`), `iterationStart`, `direction`, `fill`, `easing` and `playbackRate`. The standalone `timingAt`, `easing`, `normalizeKeyframes` and `interpolate` functions work independently of a timeline.

## Style values

Samples use kebab-case property names and CSS strings. Supply a base style to fill in keyframe endpoints. A sample context can resolve variables with `resolve(value, property)`, convert relative dimensions with `pixels(value, basis)`, and supply `width` and `height` for percentage translations.

The interpolator handles numbers, absolute lengths, percentages, angles, premultiplied sRGB colors and compatible lists of transform functions. It preserves mixed percentage and pixel lengths as CSS calculations. For 2D transforms with different function lists, the interpolator uses matrix decomposition. Other values switch discretely at the midpoint. The embedding renderer owns layout, painting and event delivery.

## Check the direction of travel

Sample the beacon just before and after `500 ms`, then repeat around `1,500 ms`. The center positions match, but the neighboring samples move in opposite directions. [Compositor](compositor.md) shows how to keep selection aligned with a transformed layer.
