import type { Cascade } from "./css-inspect-types.js"
import type { Style } from "./css-length.js"
import type { Rect } from "./public.js"

export interface InspectOptions {
  /** Restrict the cascade trace to these CSS property names. */
  properties?: readonly string[]
}

export interface SizeTrace {
  value: string
  source:
    | "specified"
    | "available"
    | "content"
    | "shrink-to-fit"
    | "min-content"
    | "max-content"
    | "aspect-ratio"
    | "intrinsic"
    | "insets"
    | "allocated"
  /** Percentage basis in CSS pixels, or null when indefinite. */
  basis: number | null
  /** Definite CSS size, expressed as a border-box length, before item allocation. */
  preferred: number | null
  /** Padding and borders along this axis. */
  extras: number
  min: number
  /** Null means unbounded. */
  max: number | null
  beforeClamp: number
  clampedBy: "min" | "max" | null
  /** Height before a table cell was stretched to match its row. */
  stretchedFrom?: number
  used: number
  content: number
}

export interface ClipTrace {
  element: string
  x: boolean
  y: boolean
  /** Viewport-relative padding box used to clip descendants at scale 1. */
  rect: Rect
  rounded: boolean
}

export interface FragmentTrace {
  /** Border box and content box in document coordinates. */
  rect: Rect
  content: Rect
  clientRect: Rect
  /** Viewport-relative rectangular intersection, before rounded corners and occlusion. */
  visibleRect: Rect | null
  /** Zero-based order through the paint tree, including text runs. */
  order: number
  /** Child indices in paint order from the root to this fragment. */
  path: number[]
}

export interface Inspection {
  element: { tag: string; id: string; classes: string[] }
  style: Style
  cascade: Cascade
  /** Union of border boxes in document coordinates, as returned by boundingBox(). */
  box: Rect | null
  fragments: FragmentTrace[]
  layout: {
    display: string
    position: string
    boxSizing: string
    /** Local translation in CSS pixels. Applied after flow sizing. */
    translation?: { x: number; y: number }
    /** Affine CSS transform for this fragment, including its origin in document coordinates. */
    transform?: { a: number; b: number; c: number; d: number; e: number; f: number }
    formattingContext: "block" | "inline" | "flex" | "grid" | "table" | "replaced" | "none"
    participation: "root" | "block" | "inline" | "flex-item" | "grid-item" | "table" | "out-of-flow" | "none"
    suppressedBy?: {
      element: string
      reason: "display:none" | "display:contents" | "closed-details" | "no-fragment"
    }
    containingBlock: {
      element: string | null
      type: "viewport" | "padding-box" | "content-box" | "grid-area"
      rect: Rect
    } | null
    /** Inline fragments and table rows take their dimensions directly from their formatting context. */
    width: SizeTrace | null
    height: SizeTrace | null
    flex?: {
      axis: "width" | "height"
      line: number
      base: number
      grow: number
      shrink: number
      min: number
      max: number | null
      size: number
    }
    grid?: {
      column: number
      row: number
      columnSpan: number
      rowSpan: number
    }
  }
  paint: {
    /** First fragment's order and child indices in the paint tree. */
    order: number | null
    path: number[] | null
    zIndex: string
    fixed: boolean
    canvasBackground: boolean
    visibility: string
    opacity: number
    effectiveOpacity: number
    clips: ClipTrace[]
    childClip: ClipTrace | null
    /** Union of the fragments' visible rectangles in the viewport. */
    visibleRect: Rect | null
  }
}
