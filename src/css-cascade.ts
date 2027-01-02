import { parse, list, type ChildNode, type Declaration as PostCSSDeclaration } from "postcss"
import selectorParser from "postcss-selector-parser"
import { calculate } from "specificity"
import { matchesMedia } from "./css-media.js"
import type { Viewport } from "./css-length.js"
import { syntaxCache } from "./css-cache.js"

export type Declaration = Pick<PostCSSDeclaration, "prop" | "value" | "important" | "source">

interface ClassSubject {
  tag: string
  classes: string[]
  ancestor?: string
  direct: boolean
}

type Specificity = { A: number; B: number; C: number }

interface Query {
  query: string
  specificity: Specificity
  index?: "tag" | "id" | "class" | ClassSubject
}
const sheetCache = syntaxCache<ChildNode[]>(64 * 1024)
const selectorCache = syntaxCache<Query[]>(64 * 1024)

// Only recognize unescaped identifiers. Lowercase type names also work in
// case-sensitive namespaces such as SVG. Leave everything else to the DOM.
function simpleQuery(query: string): Query | undefined {
  if (/^[a-z][a-z0-9-]*$/.test(query)) return { query, index: "tag", specificity: { A: 0, B: 0, C: 1 } }
  if (/^[.#][A-Za-z_][\w-]*$/.test(query)) {
    return query[0] === "#"
      ? { query, index: "id", specificity: { A: 1, B: 0, C: 0 } }
      : { query, index: "class", specificity: { A: 0, B: 1, C: 0 } }
  }
  return undefined
}

// Index a class compound such as div.row.active, optionally scoped by a
// single tag, ID or class. Only accept complete, unescaped selectors here.
function indexedQuery(query: string): Query | undefined {
  const simple = simpleQuery(query)
  if (simple || !query.includes(".")) {
    return simple
  }
  const parts = query.replace(/[\t\n\f\r ]+/g, " ").split(/( ?> ?| )/, 4)
  const subject = parts.at(-1)!
  if (parts.length > 3 || !/^(?:[a-z][a-z0-9-]*)?(?:\.[A-Za-z_][\w-]*)+$/.test(subject)) {
    return undefined
  }
  const ancestor = parts.length === 3 ? simpleQuery(parts[0]) : undefined
  if (parts.length === 3 && !ancestor) {
    return undefined
  }
  const [tag, ...classes] = subject.split(".")
  const { A, B, C } = ancestor?.specificity ?? { A: 0, B: 0, C: 0 }
  return {
    query,
    index: { tag, classes, ancestor: ancestor?.query, direct: parts[1]?.includes(">") ?? false },
    specificity: { A, B: B + classes.length, C: C + Number(!!tag) },
  }
}

function parseQueries(selector: string): Query[] {
  const indexed = indexedQuery(selector)
  if (indexed) {
    return [indexed]
  }
  return selectorParser()
    .astSync(selector)
    .nodes.map((s) => {
      const query = s.toString().trim()
      return indexedQuery(query) ?? { query, specificity: calculate(query) }
    })
}

interface Layer {
  order: number
  name?: string
  children?: Map<string, Layer>
}

export interface Block {
  important: boolean
  layer: Layer
  sourceOrder: number
  specificity: Specificity
  declarations: Declaration[]
  source?: { owner: Element; sheetIndex: number; selector: string; layer?: string }
}

function compare(a: Block, b: Block) {
  return (
    Number(a.important) - Number(b.important) ||
    (a.important ? b.layer.order - a.layer.order : a.layer.order - b.layer.order) ||
    a.specificity.A - b.specificity.A ||
    a.specificity.B - b.specificity.B ||
    a.specificity.C - b.specificity.C ||
    a.sourceOrder - b.sourceOrder
  )
}

function append(blocks: Block[], rules?: Block[]) {
  if (rules) for (const rule of rules) blocks.push(rule)
}

// Keep just the current parent's keys and visit its ancestors on demand.
// Even when many selectors end in the same class, siblings share one walk.
function scopeMatcher(identifier: (name: string) => string) {
  const parentKeys = new Set<string>()
  const outerKeys = new Set<string>()
  let previous: Element | null = null
  let next: Element | null = null

  function add(keys: Set<string>, element: Element) {
    keys.add(element.localName)
    const id = element.getAttributeNS(null, "id")
    if (id) {
      keys.add("#" + identifier(id))
    }
    const value = element.getAttributeNS(null, "class")
    if (value) {
      for (const name of identifier(value).split(/[\t\n\f\r ]+/)) {
        keys.add("." + name)
      }
    }
  }

  return (parent: Element | null, key: string, direct: boolean) => {
    if (!parent) {
      return false
    }
    if (previous !== parent) {
      parentKeys.clear()
      outerKeys.clear()
      add(parentKeys, parent)
      previous = parent
      next = parent.parentElement
    }
    if (parentKeys.has(key)) {
      return true
    }
    if (direct) {
      return false
    }
    while (!outerKeys.has(key) && next) {
      add(outerKeys, next)
      next = next.parentElement
    }
    return outerKeys.has(key)
  }
}

function classIndex(identifier: (name: string) => string) {
  const simple = new Map<string, Block[]>()
  const compounds = new Map<string, (ClassSubject & { blocks: Block[] })[]>()
  const inScope = scopeMatcher(identifier)
  function add(subject: ClassSubject, blocks: Block[]) {
    // Prefer a short candidate list for both .row.active and .active.row.
    // Repeating a class affects specificity but needs only one membership test.
    const names = subject.classes.map(identifier)
    let key = names[0]
    for (const name of names) {
      if ((compounds.get(name)?.length ?? 0) < (compounds.get(key)?.length ?? 0)) {
        key = name
      }
    }
    const classes = names.filter((name) => name !== key)
    const rules = compounds.get(key) ?? []
    const ancestor = subject.ancestor && identifier(subject.ancestor)
    rules.push({ ...subject, ancestor, classes, blocks })
    compounds.set(key, rules)
  }
  function match(element: Element, blocks: Block[]) {
    if (!simple.size && !compounds.size) {
      return
    }
    const value = element.getAttributeNS(null, "class")
    if (!value) {
      return
    }
    const names = identifier(value).split(/[\t\n\f\r ]+/)
    if (!compounds.size) {
      for (const name of names.length === 1 ? names : new Set(names)) {
        append(blocks, simple.get(name))
      }
      return
    }
    const unique = new Set(names)
    const parent = element.parentElement
    for (const name of unique) {
      append(blocks, simple.get(name))
      const rules = compounds.get(name)
      if (!rules) {
        continue
      }
      for (const rule of rules) {
        if (rule.tag && rule.tag !== element.localName) {
          continue
        }
        if (!rule.classes.every((key) => unique.has(key))) {
          continue
        }
        if (rule.ancestor && !inScope(parent, rule.ancestor, rule.direct)) {
          continue
        }
        append(blocks, rule.blocks)
      }
    }
  }
  return { simple, add, match }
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
  const quirks = document.compatMode === "BackCompat"
  const identifier = (name: string) => (quirks ? name.replace(/[A-Z]/g, (c) => c.toLowerCase()) : name)
  const classes = classIndex(identifier)
  const indexed = {
    tag: new Map<string, Block[]>(),
    id: new Map<string, Block[]>(),
    class: classes.simple,
  }
  let sourceOrder = 0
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
        queries = parseQueries(selector)
        selectors.set(selector, queries, queries.length)
      }
      // An invalid selector drops the entire list, including simple selectors.
      const matches = queries.map(({ query, index }) =>
        index ? undefined : document.querySelectorAll(query),
      )
      for (const [i, { query, specificity, index }] of queries.entries()) {
        const blocks: Block[] = groups.map((g) => ({ ...g, layer, specificity, sourceOrder: sourceOrder++ }))
        // The same parsed sheet may occur more than once in one document.
        if (focus)
          for (const block of blocks) {
            block.source = { owner, sheetIndex, selector: query, layer: layer.name }
          }
        if (typeof index === "object") {
          classes.add(index, blocks)
          continue
        }
        if (index) {
          const key = index === "tag" ? query : identifier(query.slice(1))
          const list = indexed[index].get(key)
          if (list) list.push(...blocks)
          else indexed[index].set(key, blocks)
          continue
        }
        for (const el of matches[i]!) {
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
    const blocks = matched.get(element)?.slice() ?? []
    // Look up rules while visiting the element, avoiding a full DOM scan per
    // selector. Source order breaks ties independently of class token order.
    if (indexed.tag.size) append(blocks, indexed.tag.get(element.localName))
    if (indexed.id.size) {
      const id = element.getAttributeNS(null, "id")
      if (id) append(blocks, indexed.id.get(identifier(id)))
    }
    classes.match(element, blocks)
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
              sourceOrder: Infinity,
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
