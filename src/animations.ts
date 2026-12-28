import type { AnimationHandle } from "./public.js"
import { cascade, parseDeclarations, type Block } from "./css-cascade.js"
import { rootFonts } from "./css-length.js"
import { hints, userAgent } from "./css-ua.js"
import { variables } from "./css-variables.js"
import { peer } from "./peers.js"
import { inherits, length, matchesMedia, type Style } from "./style.js"

type Frames = Keyframe[] | PropertyIndexedKeyframes
type Medium = "screen" | "print"
type Viewport = { width: number; height: number }

interface Handle extends AnimationHandle {
  effect: AnimationHandle["effect"] & { setKeyframes(frames: Frames, easing?: string): void }
  sample(
    style: Style,
    context: {
      pixels: (value: string, basis: number) => number
      resolve: (value: string, property: string) => string | undefined
      width?: number
      height?: number
    },
  ): Style
}
interface Timeline {
  currentTime: number
  seek(time: number): void
  animate(element: Element, frames: Frames, options?: number | KeyframeAnimationOptions): Handle
  getAnimations(element?: Element): Handle[]
}
interface Spec extends KeyframeAnimationOptions {
  duration: number
  animationName: string
  keyframeEasing: string
  playState: "paused" | "running"
}
interface Package {
  Timeline: new (invalidate?: () => void) => Timeline
  parseAnimations(style: Style): Spec[]
  parseKeyframes(
    css: string,
    conditions: { media: (query: string) => boolean; supports: (query: string) => boolean },
  ): Map<string, Keyframe[]>
}
interface Entry {
  spec: Spec
  signature: string
  handle: Handle
}

function definitions(
  lib: Package,
  document: Document,
  sheets: ReadonlyMap<Element, string>,
  viewport: Viewport,
  medium: Medium,
) {
  const result = new Map<string, Keyframe[]>()
  const media = (query: string) => matchesMedia(query, viewport, document, medium)
  const supports = (query: string) => !!document.defaultView?.CSS?.supports(query)
  for (const element of document.querySelectorAll("style, link[rel~=stylesheet i]")) {
    if (
      element.hasAttribute("disabled") ||
      element.getAttribute("rel")?.toLowerCase().split(/\s+/).includes("alternate")
    )
      continue
    const type = element.getAttribute("type")?.trim().toLowerCase()
    if ((type && type !== "text/css") || !media(element.getAttribute("media") ?? "")) continue
    const source = sheets.get(element) ?? (element.localName === "style" ? element.textContent : null)
    if (!source || !/@(?:-webkit-)?keyframes\b/i.test(source)) continue
    for (const [name, frames] of lib.parseKeyframes(source, { media, supports })) result.set(name, frames)
  }
  return result
}

// A newly matched CSS animation starts now. Changes to its timing or @keyframes
// update the existing effect, so a held position and script references survive.
function synchronize(
  lib: Package,
  timeline: Timeline,
  old: Map<Element, Entry[]>,
  styles: Map<Element, Style>,
  rules: Map<string, Keyframe[]>,
  print: boolean,
) {
  const next = new Map<Element, Entry[]>()
  const hidden = new Set<Element>()
  for (const [element, style] of styles) {
    if (style.display === "none" || (element.parentElement && hidden.has(element.parentElement))) {
      hidden.add(element)
      continue
    }
    if (!style["animation-name"] && !style.animation) continue
    let specs: Spec[]
    try {
      specs = lib.parseAnimations(style)
    } catch {
      continue
    }
    const previous = old.get(element)?.slice() ?? []
    const entries: Entry[] = []
    // CSS matches repeated names from the end of each list.
    for (const spec of specs.reverse()) {
      const frames = rules.get(spec.animationName)
      if (!frames) continue
      const index = previous.findLastIndex((entry) => entry.spec.animationName === spec.animationName)
      const prior = index >= 0 ? previous.splice(index, 1)[0] : undefined
      const signature = JSON.stringify([frames, spec.keyframeEasing])
      let handle: Handle
      try {
        if (print || !prior) {
          if (print && prior?.handle.playState === "idle") continue
          handle = timeline.animate(element, frames, spec)
          if (print) {
            if (prior && prior.handle.currentTime !== null) handle.currentTime = prior.handle.currentTime
            else if (spec.playState !== "paused") handle.startTime = 0
          }
        } else {
          handle = prior.handle
          if (prior.signature !== signature) handle.effect.setKeyframes(frames, spec.keyframeEasing)
          const { duration, delay, direction, iterations, fill } = spec
          const prev = prior.spec
          if (
            duration !== prev.duration ||
            delay !== prev.delay ||
            direction !== prev.direction ||
            iterations !== prev.iterations ||
            fill !== prev.fill
          )
            handle.effect.updateTiming({ duration, delay, direction, iterations, fill })
          if (handle.playState !== "idle" && spec.playState !== prev.playState) {
            if (spec.playState === "paused") handle.pause()
            else handle.play()
          }
        }
        entries.unshift({ spec, signature, handle })
      } catch {
        // Ignore a malformed CSS animation and keep processing the rest of the list.
        continue
      }
    }
    if (entries.length) next.set(element, entries)
  }
  if (!print) {
    const keep = new Set<Handle>()
    for (const entries of next.values()) for (const { handle } of entries) keep.add(handle)
    for (const entries of old.values())
      for (const { handle } of entries) if (!keep.has(handle)) handle.cancel()
  }
  return next
}

const expandable =
  /^(?:margin|padding|border(?:-color|-width|-radius|-style)?|background|inset|gap|outline|font|flex)$/
function expand(scratch: CSSStyleDeclaration, property: string, value: string) {
  if (!expandable.test(property)) return [[property, value]] as const
  scratch.cssText = ""
  scratch.setProperty(property, value)
  return Array.from(scratch, (name) => [name, scratch.getPropertyValue(name)] as const)
}

export class PageAnimations {
  readonly #document: Document
  readonly #invalidate: () => void
  #timeline?: Timeline
  #lib?: Package
  #css = new Map<Element, Entry[]>()
  #time = 0
  #syncing = false
  constructor(document: Document, invalidate: () => void = () => {}) {
    this.#document = document
    this.#invalidate = invalidate
  }
  get currentTime() {
    return this.#time
  }
  #ensure() {
    if (!this.#timeline) {
      this.#lib = peer<Package>("web-animations-typescript")
      this.#timeline = new this.#lib.Timeline(() => {
        if (!this.#syncing) this.#invalidate()
      })
      this.#timeline.seek(this.#time)
    }
    return this.#timeline
  }
  seek(timeMs: number) {
    if (!Number.isFinite(timeMs) || timeMs < 0) throw new RangeError("Expected a nonnegative animation time")
    if (timeMs === this.#time) return
    this.#time = timeMs
    if (this.#timeline) this.#timeline.seek(timeMs)
    else this.#invalidate()
  }
  animate(element: Element, frames: Frames, options?: number | KeyframeAnimationOptions): AnimationHandle {
    return this.#ensure().animate(element, frames, options)
  }
  getAnimations(element?: Element): AnimationHandle[] {
    if (!this.#timeline) return []
    const handles = this.#timeline.getAnimations(element)
    const active = new Set(handles)
    const ordered: Handle[] = []
    for (const entries of this.#css.values())
      for (const { handle } of entries) if (active.delete(handle)) ordered.push(handle)
    return ordered.concat([...active])
  }
  apply(
    styles: Map<Element, Style>,
    sheets: ReadonlyMap<Element, string>,
    viewport: Viewport,
    medium: Medium,
  ) {
    let css = false
    for (const style of styles.values())
      if (style.animation || (style["animation-name"] && style["animation-name"] !== "none")) {
        css = true
        break
      }
    if (!css && !this.#timeline) return
    const document = this.#document,
      print = medium === "print"
    this.#syncing = true
    let entries: Map<Element, Entry[]>
    try {
      const timeline = this.#ensure(),
        lib = this.#lib!
      const rules = css ? definitions(lib, document, sheets, viewport, medium) : new Map()
      const clock = print ? new lib.Timeline() : timeline
      if (print) clock.seek(this.#time)
      entries = synchronize(lib, clock, this.#css, styles, rules, print)
      if (!print) this.#css = entries
    } finally {
      this.#syncing = false
    }
    const byElement = new Map<Element, Handle[]>()
    for (const [element, list] of entries)
      byElement.set(
        element,
        list.map((entry) => entry.handle),
      )
    for (const a of this.#timeline!.getAnimations()) {
      if (a.animationName !== undefined || !styles.has(a.effect.target)) continue
      const list = byElement.get(a.effect.target) ?? []
      list.push(a)
      byElement.set(a.effect.target, list)
    }
    if (!byElement.size) return

    // Reuse the cascade's selector, layer and media matching to keep !important
    // declarations above animations and explicit inherited properties intact.
    const sheetPriority = Array.from(document.querySelectorAll("style, link[rel~=stylesheet i]")).some(
      (node) => (sheets.get(node) ?? node.textContent ?? "").includes("!"),
    )
    let blocks: ReturnType<typeof cascade> | undefined
    const scratch = document.createElement("div").style
    const inherited = new Map<Element, Record<string, string>>()
    for (const [element, original] of styles) {
      const parent = element.parentElement
      const fromParent = parent && inherited.get(parent)
      const handles = byElement.get(element)
      if (!handles && !fromParent) continue
      const style = { ...original }
      rootFonts.set(style, rootFonts.get(original) ?? 16)
      const important = new Set<string>()
      const inline = element.getAttribute("style") ?? ""
      if (fromParent || sheetPriority) blocks ??= cascade(document, viewport, sheets, undefined, medium)
      const declarations = fromParent || inline.includes("!") ? parseDeclarations(inline, document) : []
      const input: Pick<Block, "important" | "declarations">[] = blocks
        ? blocks(element, declarations)
        : [{ important: true, declarations: declarations.filter((d) => d.important) }]
      if (fromParent) {
        Object.assign(style, fromParent)
        // UA controls and presentation attributes can override inherited colors and fonts.
        input.unshift({
          important: false,
          declarations: parseDeclarations(userAgent(element) + ";" + hints(element), document),
        })
      }
      for (const block of input) {
        if (!block.important && !fromParent) continue
        for (const d of block.declarations) {
          const property = d.prop.startsWith("--") ? d.prop : d.prop.toLowerCase()
          for (const [key, value] of expand(scratch, property, d.value)) {
            if (block.important) important.add(key)
            if (fromParent && Object.hasOwn(fromParent, key))
              style[key] = value === "inherit" || value === "unset" ? fromParent[key] : original[key]
          }
        }
      }
      if (handles && !important.has("all")) {
        const resolve = variables(style, new Map()).resolve
        const pixels = (value: string, basis: number) => length(value, basis, style, viewport, NaN)
        const context = {
          pixels,
          width: pixels(style.width, NaN),
          height: pixels(style.height, NaN),
          resolve: (v: string, key: string) =>
            v === "inherit" && parent ? styles.get(parent)?.[key] : resolve(v),
        }
        for (const handle of handles) {
          const sample = handle.sample(style, context)
          for (const [key, v] of Object.entries(sample)) {
            for (const [prop, value] of expand(scratch, key, v))
              if (!important.has(prop)) {
                style[prop] =
                  prop === "font-size"
                    ? length(
                        value,
                        parseFloat(original["font-size"]),
                        original,
                        viewport,
                        parseFloat(original["font-size"]),
                      ) + "px"
                    : value
              }
          }
        }
      }
      const changes: Record<string, string> = {}
      for (const name in style)
        if (inherits(name) && style[name] !== original[name]) changes[name] = style[name]
      if (Object.keys(changes).length) inherited.set(element, changes)
      styles.set(element, style)
    }
  }
}
