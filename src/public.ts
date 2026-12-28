export interface Viewport {
  width: number
  height: number
}
export interface Rect extends Viewport {
  x: number
  y: number
}

export type Renderer = "native" | "skia-typescript"

export interface ScreenshotOptions {
  renderer?: Renderer
  fullPage?: boolean
  scale?: number
  background?: string
}
export interface TextMatch extends Rect {
  text: string
  element: Element
}
