import type { FilterProgram } from "./filters.js"
import type { Vector } from "./vector.js"
import type { Matrix } from "./compositor.js"
import type { Image } from "@napi-rs/canvas"
import type { Style } from "./style.js"

import type { Rect, Viewport } from "./public.js"
export type { Rect, Viewport } from "./public.js"
export type ImageAsset = Image | Vector

interface Positioned extends Rect {
  /** Actual line box relative to this fragment, retained for page and column breaks. */
  line?: { offset: number; height: number }
  world?: Matrix
  projected?: Rect
}

export interface Box extends Positioned {
  transform?: Matrix
  inverse?: Matrix | null
  kind: "box"
  element: Element
  style: Style
  content: Rect
  /** Auto heights receive their final size after the percentage basis was chosen. */
  definiteHeight?: boolean
  /** A zero translation still creates a containing block and stacking context. */
  translation?: { x: number; y: number }
  fixedToAncestor?: boolean
  /** Overflow of lines containing atomic inlines, relative to the content origin. */
  lineExtent?: Viewport
  children: (Box | TextRun)[]
  /** Paint order can skip non-stacking layout ancestors, retaining their overflow clips. */
  paintChildren?: (Box | TextRun)[]
  paintAncestors?: Box[]
  paintClips?: Box[]
  image?: ImageAsset
  filter?: FilterProgram
}

export interface TextRun extends Positioned {
  kind: "text"
  element: Element
  style: Style
  text: string
}
