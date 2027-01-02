export type RGBA = readonly [number, number, number, number]

export type ColorFunction =
  "brightness" | "contrast" | "grayscale" | "hue-rotate" | "invert" | "opacity" | "saturate" | "sepia"

export type FilterOperation =
  | { readonly type: ColorFunction; readonly amount: number }
  | { readonly type: "blur"; readonly sigma: number }
  | {
      readonly type: "drop-shadow"
      readonly x: number
      readonly y: number
      readonly sigma: number
      readonly color: RGBA
    }

export interface Outsets {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** Each bilinear shadow may reach a whole pixel past its integer offset. */
export function outsetsOf(operations: readonly FilterOperation[], scale = 1): Outsets {
  let left = 0,
    top = 0,
    right = 0,
    bottom = 0
  for (const op of operations) {
    if (op.type !== "blur" && op.type !== "drop-shadow") continue
    if (op.type === "drop-shadow" && !op.color[3]) continue
    const extent = Math.ceil(3 * op.sigma * scale)
    const x = op.type === "drop-shadow" ? op.x * scale : 0,
      y = op.type === "drop-shadow" ? op.y * scale : 0
    left += Math.max(0, extent - Math.floor(x))
    right += Math.max(0, extent + Math.ceil(x))
    top += Math.max(0, extent - Math.floor(y))
    bottom += Math.max(0, extent + Math.ceil(y))
  }
  if (![left, right, top, bottom].every(Number.isFinite)) throw new RangeError("Filter extent is too large")
  return Object.freeze({ left, right, top, bottom })
}
