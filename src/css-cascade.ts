import { parse, list, type ChildNode, type Declaration as PostCSSDeclaration } from "postcss"
import selectorParser from "postcss-selector-parser"
import { calculate } from "specificity"
import { matchesMedia } from "./css-media.js"
import type { Viewport } from "./css-length.js"
import { syntaxCache } from "./css-cache.js"

export type Declaration = Pick<PostCSSDeclaration, "prop" | "value" | "important" | "source">
const sheetCache = syntaxCache<ChildNode[]>(64 * 1024)
const selectorCache = syntaxCache<{ query: string; specificity: ReturnType<typeof calculate> }[]>(64 * 1024)

interface Layer {
  order: number
  name?: string
  children?: Map<string, Layer>
}

export interface Block {
  important: boolean
  layer: Layer
  specificity: ReturnType<typeof calculate>
  declarations: Declaration[]
  source?: { owner: Element; sheetIndex: number; selector: string; layer?: string }
}

function compare(a: Block, b: Block) {
  return (
    Number(a.important) - Number(b.important) ||
    (a.important ? b.layer.order - a.layer.order : a.layer.order - b.layer.order) ||
    a.specificity.A - b.specificity.A ||
    a.specificity.B - b.specificity.B ||
    a.specificity.C - b.specificity.C
  )
}

export function sameLayer(a: Block, b?: Block) {
  return a.layer === b?.layer && a.important === b.important
}

// Custom properties cascade before var() substitution. Save the raw value at
// the start of each layer so a rollback can restore even a forward reference.
export function customProperties(blocks: Block[]) {
  const values = new Map<string, string>()
  let previous: Map<string, string | undefined> | undefined
  let last: Block | undefined
  for (const block of blocks) {
    for (const { prop, value } of block.declarations) {
      if (!prop.startsWith("--")) continue
      previous ??= new Map()
      if (!sameLayer(block, last)) previous.clear()
      last = block
      if (!previous.has(prop)) previous.set(prop, values.get(prop))
      const next = /^revert-layer\s*$/i.test(value) ? previous.get(prop) : value
      if (next === undefined) values.delete(prop)
      else values.set(prop, next)
    }
  }
  return values
}

// Direct declarations outrank all sublayers, and later siblings outrank
// earlier ones. Traverse from strongest to weakest after all sheets have
// registered their layers, so a reopened layer keeps its original position.
function rankLayers(root: Layer) {
  const stack = [root]
  let order = 0
  while (stack.length) {
    const layer = stack.pop()!
    layer.order = order--
    if (layer.children) for (const child of layer.children.values()) stack.push(child)
  }
}

function nestedSelector(selector: string, parent: string) {
  const scope = ":is(" + parent + ")"
  const result: string[] = []
  let size = selector.length
  try {
    for (const part of selectorParser().astSync(selector).nodes) {
      let explicit = false
      part.walkNesting((node) => {
        explicit = true
        size += scope.length
        node.value = scope
      })
      if (!explicit) size += scope.length + 1
      if (size > 65536) return ""
      result.push((explicit ? "" : scope + " ") + part.toString())
    }
    return result.join(",")
  } catch {
    return ""
  }
}

// PostCSS preserves pending shorthands containing var(). For malformed input, let
// the CSSOM parser recover the surrounding valid rules.
function parseSheet(text: string, document: Document): ChildNode[] {
  try {
    return parse(text).nodes
  } catch {
    const view = document.defaultView
    if (!view) return []
    try {
      const css = new view.CSSStyleSheet()
      css.replaceSync(text)
      return parse(Array.from(css.cssRules, (r) => r.cssText).join("\n")).nodes
    } catch {
      return []
    }
  }
}

export function parseDeclarations(text: string, document: Document, locations = false): Declaration[] {
  if (!text) return []
  let nodes: ChildNode[]
  try {
    nodes = parse(text).nodes
  } catch {
    const style = document.createElement("div").style
    style.cssText = text
    nodes = parse(style.cssText).nodes
  }
  // Discard the parser tree and its source locations for inline declarations.
  const declarations = nodes.filter((n) => n.type === "decl")
  return locations
    ? declarations
    : declarations.map(({ prop, value, important }) => ({ prop, value, important }))
}

export function cascade(
  document: Document,
  viewport: Viewport,
  sheets: ReadonlyMap<Element, string>,
  focus?: ReadonlySet<Element>,
  medium: "screen" | "print" = "screen",
) {
  const matched = new Map<Element, Block[]>()
  const root: Layer = { order: 0 }
  const inlineNormal: Layer = { order: Infinity }
  const inlineImportant: Layer = { order: -Infinity }
  let anonymous = 0
  let owner: Element,
    sheetIndex = -1
  const parsed = sheetCache(document)
  const selectors = selectorCache(document)
  function sublayer(parent: Layer, path: string) {
    // A qualified name and nested @layer rules refer to the same layer.
    for (const key of path ? list.split(path, ["."], true) : ["#" + anonymous++]) {
      const children = (parent.children ??= new Map<string, Layer>())
      let child = children.get(key)
      if (!child) {
        child = { order: 0 }
        if (focus) child.name = parent.name ? parent.name + "." + key : key
        children.set(key, child)
      }
      parent = child
    }
    return parent
  }
  function collect(selector: string, declarations: Declaration[], layer: Layer) {
    if (!declarations.length) return
    const groups = [false, true]
      .map((important) => ({
        important,
        declarations: declarations.filter((n) => !!n.important === important),
      }))
      .filter((g) => g.declarations.length)
    try {
      let queries = selectors.get(selector)
      if (!queries) {
        queries = selectorParser()
          .astSync(selector)
          .nodes.map((s) => {
            const query = s.toString().trim()
            return { query, specificity: calculate(query) }
          })
        selectors.set(selector, queries, queries.length)
      }
      // Each pass matches the current DOM, including checked/focused controls.
      const matches = queries.map(({ query, specificity }) => ({
        elements: document.querySelectorAll(query),
        query,
        specificity,
      }))
      for (const { elements, query, specificity } of matches) {
        const blocks: Block[] = groups.map((g) => ({ ...g, layer, specificity }))
        // The same parsed sheet may occur more than once in one document.
        if (focus)
          for (const block of blocks) {
            block.source = { owner, sheetIndex, selector: query, layer: layer.name }
          }
        for (const el of elements) {
          if (focus && !focus.has(el)) continue
          const list = matched.get(el)
          if (list) list.push(...blocks)
          else matched.set(el, blocks.slice())
        }
      }
    } catch {
      // An invalid selector list drops this rule and leaves subsequent rules intact.
    }
  }

  function visit(nodes: ChildNode[], layer = root, parent = "", depth = 0) {
    if (depth > 48) return
    let declarations: Declaration[] = []
    for (const node of nodes) {
      if (node.type === "comment") continue
      if (node.type === "decl") {
        if (parent) declarations.push(node)
        continue
      }
      if (declarations.length) {
        collect(parent, declarations, layer)
        declarations = []
      }
      if (node.type === "rule") {
        const selector = parent ? nestedSelector(node.selector, parent) : node.selector
        if (selector && selector.length <= 65536) visit(node.nodes, layer, selector, depth + 1)
      } else if (node.type === "atrule") {
        const kind = node.name.toLowerCase()
        if (kind === "layer") {
          if (!node.nodes) for (const name of list.comma(node.params)) sublayer(layer, name)
          else visit(node.nodes, sublayer(layer, node.params), parent, depth + 1)
        } else if (
          node.nodes &&
          ((kind === "media" && matchesMedia(node.params, viewport, document, medium)) ||
            (kind === "supports" && document.defaultView?.CSS?.supports(node.params)))
        )
          visit(node.nodes, layer, parent, depth + 1)
      }
    }
    if (declarations.length) collect(parent, declarations, layer)
  }

  for (const el of document.querySelectorAll("style, link[rel~=stylesheet i]")) {
    owner = el
    sheetIndex++
    if (
      el.hasAttribute("disabled") ||
      el.getAttribute("rel")?.toLowerCase().split(/\s+/).includes("alternate")
    )
      continue
    const type = el.getAttribute("type")?.trim().toLowerCase()
    if (type && type !== "text/css") continue
    const text = sheets.get(el) ?? (el.localName === "style" ? el.textContent : null)
    if (text && matchesMedia(el.getAttribute("media") ?? "", viewport, document, medium)) {
      let nodes = parsed.get(text)
      if (!nodes) {
        nodes = parseSheet(text, document)
        parsed.set(text, nodes, nodes.length)
      }
      visit(nodes)
    }
  }
  if (root.children) rankLayers(root)
  const inlineBlocks = new Map<Declaration[], Block[]>()
  return (element: Element, inline: Declaration[]): Block[] => {
    const blocks = matched.get(element) ?? []
    if (inline.length) {
      let extra = inlineBlocks.get(inline)
      if (!extra) {
        extra = []
        for (const important of [false, true]) {
          const declarations = inline.filter((n) => !!n.important === important)
          if (declarations.length)
            extra.push({
              important,
              layer: important ? inlineImportant : inlineNormal,
              specificity: { A: Infinity, B: 0, C: 0 },
              declarations,
            })
        }
        inlineBlocks.set(inline, extra)
      }
      blocks.push(...extra)
    }
    return blocks.length > 1 ? blocks.sort(compare) : blocks
  }
}
