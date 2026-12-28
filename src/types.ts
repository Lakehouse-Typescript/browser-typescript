import type { Image } from "@napi-rs/canvas"
import type { Style } from "./style.js"

import type { Rect, Viewport } from "./public.js"
export type { Rect, Viewport } from "./public.js"
export interface Box extends Rect {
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
  image?: Image
}

export interface TextRun extends Rect {
  kind: "text"
  element: Element
  style: Style
  text: string
}
