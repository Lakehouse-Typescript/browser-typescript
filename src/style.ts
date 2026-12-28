import {
  cascade,
  customProperties,
  parseDeclarations,
  sameLayer,
  type Block,
  type Declaration,
} from "./css-cascade.js"
import { syntaxCache } from "./css-cache.js"
import { length, rootFonts, type Style, type Viewport } from "./css-length.js"
import { hints, userAgent } from "./css-ua.js"
import { variables } from "./css-variables.js"

export { length, type Style } from "./css-length.js"
export { installMedia, matchesMedia } from "./css-media.js"

const inherited: Style = {
  color: "black",
  direction: "ltr",
  visibility: "visible",
  "font-family": "Times New Roman, serif",
  "font-size": "16px",
  "font-style": "normal",
  "font-weight": "400",
  "font-kerning": "auto",
  "line-height": "normal",
  "letter-spacing": "normal",
  "word-spacing": "normal",
  "text-align": "start",
  "text-transform": "none",
  "white-space": "normal",
  "text-shadow": "none",
  "text-indent": "0px",
  orphans: "2",
  widows: "2",
  "word-break": "normal",
  "overflow-wrap": "normal",
  "list-style-type": "disc",
  "list-style-position": "outside",
  "border-collapse": "separate",
  "border-spacing": "0px",
  "pointer-events": "auto",
  cursor: "auto",
}
const defaults: Record<string, string> = {
  ...inherited,
  "font-size": "medium",
  display: "inline",
  position: "static",
  "box-sizing": "content-box",
  opacity: "1",
  "overflow-x": "visible",
  "overflow-y": "visible",
  "background-color": "transparent",
  "background-image": "none",
  "text-decoration-line": "none",
  "vertical-align": "baseline",
  "box-shadow": "none",
  "flex-grow": "0",
  "flex-shrink": "1",
  "flex-basis": "auto",
  "flex-direction": "row",
  "flex-wrap": "nowrap",
  width: "auto",
  height: "auto",
  "min-width": "auto",
  "min-height": "auto",
  "max-width": "none",
  "max-height": "none",
}
const sides = ["top", "right", "bottom", "left"]
for (const side of sides) {
  defaults["border-" + side + "-style"] = "none"
  defaults["border-" + side + "-color"] = "currentcolor"
  defaults["border-" + side + "-width"] = "medium"
  defaults["padding-" + side] = defaults["margin-" + side] = "0px"
}
const initial: Style = { ...defaults }
const rootParent: Style = { ...initial, "font-size": "16px" }
const declarationCache = syntaxCache<Declaration[]>(256 * 1024)
const expansionCache = syntaxCache<[string, string][]>(256 * 1024)

function expander(document: Document) {
  let scratch: CSSStyleDeclaration | undefined
  const cache = expansionCache(document)
  return (name: string, value: string) => {
    const key = name + ":" + value
    const cached = cache.get(key)
    if (cached) return cached
    scratch ??= document.createElement("div").style
    scratch.cssText = ""
    scratch.setProperty(name, value)
    const pairs: [string, string][] = []
    // These CSSOM shorthands are the units consumed by layout and painting.
    if (["box-shadow", "text-align", "vertical-align", "white-space"].includes(name)) {
      const v = scratch.getPropertyValue(name)
      if (v) pairs.push([name, v])
    } else {
      for (const property of scratch) {
        const v = scratch.getPropertyValue(property)
        if (v) pairs.push([property, v])
      }
    }
    cache.set(key, pairs, pairs.length)
    return pairs
  }
}

function physical(name: string, rtl: boolean) {
  if (/^(?:min-|max-)?(?:inline|block)-size$/.test(name))
    return name.replace("inline-size", "width").replace("block-size", "height")
  if (!name.includes("-block-") && !name.includes("-inline-")) return name
  return name
    .replace("block-start", "top")
    .replace("block-end", "bottom")
    .replace("inline-start", rtl ? "right" : "left")
    .replace("inline-end", rtl ? "left" : "right")
    .replace(/^inset-/, "")
}

const fontSizes: Style = {
  "xx-small": "9px",
  "x-small": "10px",
  small: "13px",
  medium: "16px",
  large: "18px",
  "x-large": "24px",
  "xx-large": "32px",
  "xxx-large": "48px",
  smaller: "83.33333333333333%",
  larger: "120%",
}
const borderWidths: Style = { thin: "1px", medium: "3px", thick: "5px" }

function compute(style: Record<string, string>, parent: Style, viewport: Viewport, root: boolean) {
  const relative = parseFloat(parent["font-size"])
  const specified = style["font-size"]
  const fixed = specified === "medium" && /^monospace(?:,|$)/i.test(style["font-family"])
  const size = fixed
    ? 13
    : Math.max(0, length(fontSizes[specified] ?? specified, relative, parent, viewport, relative))
  style["font-size"] = size + "px"
  rootFonts.set(style, root ? size : (rootFonts.get(parent) ?? 16))
  const weight = Number(parent["font-weight"])
  switch (style["font-weight"]) {
    case "normal":
      style["font-weight"] = "400"
      break
    case "bold":
      style["font-weight"] = "700"
      break
    case "bolder":
      style["font-weight"] = String(weight < 350 ? 400 : weight < 550 ? 700 : Math.max(900, weight))
      break
    case "lighter":
      style["font-weight"] = String(weight < 550 ? Math.min(100, weight) : weight < 750 ? 400 : 700)
      break
  }
  const height = style["line-height"]
  if (height !== "normal" && !Number.isFinite(Number(height)))
    style["line-height"] = Math.max(0, length(height, size, style, viewport, size * 1.2)) + "px"
  for (const name of ["letter-spacing", "word-spacing"]) {
    if (style[name] !== "normal") style[name] = length(style[name], size, style, viewport) + "px"
  }
  if (style.color === "currentcolor") style.color = parent.color
  if (style["background-color"] === "currentcolor") style["background-color"] = style.color
  if (Number.isFinite(Number(style.opacity)))
    style.opacity = String(Math.min(1, Math.max(0, Number(style.opacity))))

  // Out-of-flow boxes and direct flex/grid items establish block-level boxes.
  if (root || /^(absolute|fixed)$/.test(style.position) || /^(inline-)?(flex|grid)$/.test(parent.display)) {
    if (style.display === "inline" || style.display === "inline-block") style.display = "block"
    else style.display = style.display.replace(/^inline-/, "")
  }
  if ([style["overflow-x"], style["overflow-y"]].some((v) => v !== "visible" && v !== "clip")) {
    for (const axis of ["overflow-x", "overflow-y"]) {
      if (style[axis] === "visible") style[axis] = "auto"
      if (style[axis] === "clip") style[axis] = "hidden"
    }
  }
  for (const side of sides) {
    const prefix = "border-" + side + "-"
    const width = style[prefix + "width"]
    const pixels = /^(none|hidden)$/.test(style[prefix + "style"])
      ? 0
      : length(borderWidths[width] ?? width, 0, style, viewport)
    // CSS borders snap to whole device pixels before they contribute to layout.
    style[prefix + "width"] = (pixels > 0 ? Math.max(1, Math.floor(pixels)) : 0) + "px"
    if (style[prefix + "color"] === "currentcolor") style[prefix + "color"] = style.color
  }
}

export function inherits(name: string): boolean {
  return name.startsWith("--") || Object.hasOwn(inherited, name)
}

export interface CascadeRecorder {
  path: ReadonlySet<Element>
  record(
    element: Element,
    origin: Block | "user-agent" | "presentation" | "hidden",
    declaration: Declaration,
    property: string,
    expanded?: string,
    invalidAtComputedValueTime?: boolean,
  ): void
}

// Walk parents before children without materializing a '*' selector result.
function* elements(document: Document) {
  const walker = document.createTreeWalker(document, 1 /* SHOW_ELEMENT */)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) yield node as Element
}

export function computeStyles(
  document: Document,
  viewport: Viewport,
  sheets: ReadonlyMap<Element, string> = new Map(),
  trace?: CascadeRecorder,
  medium: "screen" | "print" = "screen",
): Map<Element, Style> {
  const rules = cascade(document, viewport, sheets, trace?.path, medium)
  const expand = expander(document)
  const styles = new Map<Element, Style>()
  const defaultSize = new WeakSet<Style>([rootParent])
  const parsed = trace ? new Map<string, Declaration[]>() : declarationCache(document)
  function declarations(text: string) {
    let result = parsed.get(text)
    if (!result) {
      result = parseDeclarations(text, document, !!trace)
      parsed.set(text, result, result.length)
    }
    return result
  }
  // Share only within this pass. The parent carries inherited properties, root font
  // size and formatting context. Ordered rule identities include selector matches,
  // cascade layers and inline declarations, even for stateful selectors.
  const shared = new Map<string, Style>()
  const inheritedVariables = new Map<Style, ReturnType<typeof variables>>()
  const ids = new Map<object, number>()
  function id(input: object): number {
    let value = ids.get(input)
    if (value === undefined) {
      value = ids.size
      ids.set(input, value)
    }
    return value
  }
  for (const element of trace?.path ?? elements(document)) {
    const parentElement = element.parentElement
    const parent = parentElement ? styles.get(parentElement)! : rootParent
    const blocks = rules(element, declarations(element.getAttribute("style") ?? ""))
    const uaDeclarations = declarations(userAgent(element))
    const presentation = declarations(hints(element))
    const hidden = element.localName === "input" && element.getAttribute("type")?.toLowerCase() === "hidden"
    let key = id(parent) + ":" + id(uaDeclarations) + ":" + id(presentation) + (hidden ? ":h" : "")
    for (const block of blocks) key += ":" + id(block)
    const same = shared.get(key)
    if (same && !trace) {
      styles.set(element, same)
      continue
    }
    const author = blocks.flatMap((block) => block.declarations)
    const custom = customProperties(blocks)
    let scope = custom.size ? undefined : inheritedVariables.get(parent)
    if (!scope) {
      const inheritsOnly = !custom.size
      scope = variables(parent, custom)
      if (inheritsOnly) inheritedVariables.set(parent, scope)
    }
    const { values, resolve } = scope
    const style: Record<string, string> = { ...initial, ...values }
    for (const name in inherited) style[name] = parent[name]
    if (defaultSize.has(parent)) style["font-size"] = "medium"
    let direction = parent.direction
    const list = [...presentation, ...author]
    for (const d of list)
      if (d.prop.toLowerCase() === "direction") {
        const dir = resolve(d.value)?.toLowerCase()
        if (dir === "rtl" || dir === "ltr") direction = dir
        else if (dir === "initial") direction = "ltr"
        else if (dir === "inherit" || dir === "unset") direction = parent.direction
      }
    const rtl = direction === "rtl"
    function apply(
      items: Declaration[],
      ua?: Style,
      previousLayer?: Style,
      origin: Block | "user-agent" | "presentation" = "user-agent",
    ) {
      for (const d of items) {
        if (d.prop.startsWith("--")) {
          trace?.record(element, origin, d, d.prop, d.value)
          continue
        }
        const prop = d.prop.toLowerCase()
        const pending = /\bvar\(/i.test(d.value)
        const value = pending ? resolve(d.value) : d.value
        let entries = expand(prop, value ?? "unset")
        const invalid = pending && (value === undefined || !entries.length)
        if (!entries.length && pending) entries = expand(prop, "unset")
        if (trace && !entries.length) {
          const affected = expand(prop, "unset")
          if (affected.length) {
            for (const [raw] of affected) trace.record(element, origin, d, physical(raw, rtl))
          } else trace.record(element, origin, d, prop)
        }
        if (prop === "all" && entries.length) {
          const keyword = entries[0][1]
          entries = Object.keys(style)
            .filter((key) => key !== "direction" && key !== "unicode-bidi" && !key.startsWith("--"))
            .map((key) => [key, keyword])
        }
        for (const [raw, v] of entries) {
          const name = physical(raw, rtl)
          trace?.record(element, origin, d, name, v, invalid)
          let next: string | undefined = v
          if (v === "inherit" || (v === "unset" && Object.hasOwn(inherited, name))) {
            next = name === "font-size" && defaultSize.has(parent) ? "medium" : parent[name]
          } else if (v === "initial" || v === "unset") next = initial[name]
          else if (v === "revert") next = ua?.[name]
          else if (v === "revert-layer") next = (previousLayer ?? ua)?.[name]
          if (next === undefined) delete style[name]
          else style[name] = next
        }
      }
    }
    apply(uaDeclarations)
    // Preserve layer boundaries only for declarations which can roll the cascade back.
    if (
      trace ||
      author.some(
        (d) =>
          /\brevert/i.test(d.value) || (/\bvar\(/i.test(d.value) && /^revert/i.test(resolve(d.value) ?? "")),
      )
    ) {
      const ua = { ...style }
      apply(presentation, undefined, undefined, "presentation")
      let previousLayer: Style | undefined
      let last: (typeof blocks)[number] | undefined
      for (const block of blocks) {
        if (!sameLayer(block, last)) previousLayer = { ...style }
        apply(block.declarations, ua, previousLayer, block)
        last = block
      }
    } else apply(list)
    if (hidden) {
      style.display = "none"
      trace?.record(element, "hidden", { prop: "display", value: "none", important: true }, "display", "none")
    }
    if (style["font-size"] === "medium") defaultSize.add(style)
    compute(style, parent, viewport, element === document.documentElement)
    styles.set(element, style)
    shared.set(key, style)
  }
  return styles
}
