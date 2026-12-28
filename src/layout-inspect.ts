import type { Edges, sizing } from "./geometry.js"
import type { Inspection, SizeTrace } from "./inspect-types.js"
import type { Box, Rect, Viewport } from "./types.js"

export function describeElement(element: Element) {
  const suffix = element.id ? "#" + element.id : Array.from(element.classList, (name) => "." + name).join("")
  return element.localName + suffix
}

type Limits = ReturnType<typeof sizing>

function finite(n: number) {
  return Number.isFinite(n) ? n : null
}

// The final layout pass for a flex or grid item supersedes any intrinsic probes.
// Copy percentage bases now, before auto heights on the parent become definite.
export class LayoutTrace {
  constructor(readonly target: Element) {}

  width?: SizeTrace
  height?: SizeTrace
  flex?: Inspection["layout"]["flex"]
  grid?: Inspection["layout"]["grid"]
  gridArea?: Rect
  readonly intrinsicWidths = new Map<string, number>()

  private size(
    box: Box,
    axis: "width" | "height",
    source: SizeTrace["source"],
    basis: number,
    extras: number,
    beforeClamp: number,
    limits: Limits,
  ) {
    const { min, max, preferred } = limits
    const used = box[axis]
    this[axis] = {
      value: box.style[axis],
      source,
      basis: finite(basis),
      preferred: finite(preferred),
      extras,
      min,
      max: finite(max),
      beforeClamp,
      clampedBy: used === beforeClamp ? null : used === min ? "min" : "max",
      used,
      content: box.content[axis],
    }
  }

  capture(
    box: Box,
    parent: Viewport,
    edges: Edges,
    horizontal: Limits,
    vertical: Limits,
    rawWidth: number,
    rawHeight: number,
    widthSource: SizeTrace["source"],
    heightSource: SizeTrace["source"],
  ) {
    // Intrinsic probes already apply min/max for their callers. Recover the
    // original candidate so the trace explains a clamp during that earlier pass.
    if (widthSource === "shrink-to-fit" || widthSource === "min-content" || widthSource === "max-content") {
      const key = parent.width + ":" + (widthSource === "min-content")
      const natural = this.intrinsicWidths.get(key)
      if (natural !== undefined)
        rawWidth =
          widthSource === "shrink-to-fit" ? Math.min(parent.width - edges.ml - edges.mr, natural) : natural
    }
    this.size(box, "width", widthSource, parent.width, edges.horizontal, rawWidth, horizontal)
    this.size(box, "height", heightSource, parent.height, edges.vertical, rawHeight, vertical)
  }
}
