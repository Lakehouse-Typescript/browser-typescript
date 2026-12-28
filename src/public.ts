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

export interface PDFOptions {
  /** Override the page setting for column layout and paginated output. */
  fragmentation?: boolean
  /** Seek the document animation clock before print, in milliseconds. */
  time?: number
  /** Single document-sized sheet by default. Paper dimensions and margins use PDF points. */
  format?: "document" | "A4" | "Letter" | Viewport
  margin?: number
  media?: "print" | "screen"
  background?: string
  title?: string
  author?: string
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
