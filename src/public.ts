export interface Viewport {
  width: number
  height: number
}
export interface Rect extends Viewport {
  x: number
  y: number
}

export type Renderer = "native" | "skia-typescript"

/** A caller-owned, top-down image with four straight-alpha bytes per pixel. */
export interface PixelFrame extends Viewport {
  data: Uint8ClampedArray
}

export interface ScreenshotOptions {
  /** Seek the document animation clock before capture, in milliseconds. */
  time?: number
  renderer?: Renderer
  fullPage?: boolean
  scale?: number
  background?: string
}
export interface TextMatch extends Rect {
  text: string
  element: Element
}

export type TextLayoutOptions =
  | "native"
  | "text-layout-typescript"
  | {
      /** Local font data in fallback order. CSS can select a family directly. */
      fonts?: readonly { family: string; data: Uint8Array }[]
    }

interface PrintOptions {
  /** One-based sheets in document order, for example "1, 3-5, 8-". */
  pageRanges?: string
  /** Override the page setting for column layout and paginated output. */
  fragmentation?: boolean
  /** Seek the document animation clock before print, in milliseconds. */
  time?: number
  /** Single document-sized sheet by default. Paper dimensions and margins use PDF points. */
  format?: "document" | "A4" | "Letter" | Viewport
  margin?: number
  media?: "print" | "screen"
  background?: string
}

export interface PDFOptions extends PrintOptions {
  title?: string
  author?: string
}

export interface PrintPreviewOptions extends PrintOptions {
  renderer?: Renderer
  /** Raster scale relative to 96 pixels per inch. */
  scale?: number
}

export interface PrintPreviewPage {
  /** One-based position in the complete document. */
  pageNumber: number
  /** Total sheets before page range selection, including parity blanks. */
  pageCount: number
  png: Uint8Array
}

/** The synchronous subset shared by host code and the isolated document. */
export interface AnimationHandle {
  id: string
  readonly animationName?: string
  currentTime: number | null
  startTime: number | null
  playbackRate: number
  readonly pending: boolean
  readonly playState: AnimationPlayState
  play(): void
  pause(): void
  reverse(): void
  cancel(): void
  finish(): void
  updatePlaybackRate(rate: number): void
  readonly effect: {
    readonly target: Element
    getTiming(): EffectTiming
    getComputedTiming(): ComputedEffectTiming
    getKeyframes(): ComputedKeyframe[]
    setKeyframes(frames: Keyframe[] | PropertyIndexedKeyframes): void
    updateTiming(options?: OptionalEffectTiming): void
  }
}
