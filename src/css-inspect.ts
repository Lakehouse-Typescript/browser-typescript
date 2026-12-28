import { Input } from "postcss"
import { sameLayer, type Declaration } from "./css-cascade.js"
import type { Cascade, DeclarationSource, DeclarationTrace, PropertyTrace } from "./css-inspect-types.js"
import { references, variables } from "./css-variables.js"
import { describeElement } from "./layout-inspect.js"
import type { Sheet } from "./resource-css.js"
import { computeStyles, inherits, type CascadeRecorder } from "./style.js"
import type { View } from "./view.js"

export type { Cascade, DeclarationSource, DeclarationTrace, PropertyTrace } from "./css-inspect-types.js"

interface Candidate {
  element: Element
  origin: Parameters<CascadeRecorder["record"]>[1]
  declaration: Declaration
  expanded?: string
  invalid?: boolean
}

function sources(view: View) {
  const inputs = new Map<Sheet, Input>()
  return ({ element, origin, declaration }: Candidate): DeclarationSource => {
    const source: DeclarationSource = { element: describeElement(element) }
    if (typeof origin === "string") return source
    const rule = origin.source
    const owner = rule?.owner
    const sheet = owner && view.assets.sheets.get(owner)
    const map = owner && view.assets.sheetSources?.get(owner)
    const original = map && map.css === sheet ? map : undefined
    source.url =
      owner?.localName === "link"
        ? (original?.root.url ?? (owner as HTMLLinkElement).href)
        : view.document.URL
    if (rule) source.sheetIndex = rule.sheetIndex
    const parsed = declaration.source
    if (!parsed?.start) return source
    const css = owner ? (sheet ?? owner.textContent) : element.getAttribute("style")
    // Error recovery can reserialize a stylesheet. Its offsets no longer identify the authored CSS.
    if (parsed.input.css !== css) return source
    const { line, column, offset } = parsed.start
    if (original && owner) {
      const span = original.spans.find((part) => offset >= part.start && offset < part.end)
      if (span) {
        if (span.sheet !== original.root) source.url = span.sheet.url
        if (span.sheet.css !== css) {
          let input = inputs.get(span.sheet)
          if (!input) {
            input = new Input(span.sheet.css, { map: false })
            inputs.set(span.sheet, input)
          }
          const position = input.fromOffset(span.offset + offset - span.start)
          if (position) return { ...source, line: position.line, column: position.col }
          return source
        }
      }
    }
    return { ...source, line, column }
  }
}

// Selector lists may match the same element more than once. Keep the strongest
// matching arm, while preserving identical rules from distinct stylesheet owners.
function ordered(list: Candidate[]) {
  const seen = new Set<string>()
  return list.reverse().filter(({ origin, declaration }) => {
    if (typeof origin === "string" || !origin.source || !declaration.source?.start) return true
    const key = origin.source.sheetIndex + ":" + declaration.source.start.offset
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Follow the same layer boundaries as the rollback snapshots in computeStyles.
function supplier(candidates: Candidate[]) {
  for (let i = 0; i < candidates.length;) {
    const item = candidates[i]
    const block = item.origin
    if (typeof block === "string") return item
    const value = item.expanded?.trim().toLowerCase()
    if (value === "revert") return candidates.find((entry) => entry.origin === "user-agent")
    if (value !== "revert-layer") return item
    while (++i < candidates.length) {
      const origin = candidates[i].origin
      if (typeof origin === "string" || !sameLayer(origin, block)) break
    }
  }
  return undefined
}

export function inspectCascade(view: View, element: Element, properties?: readonly string[]): Cascade {
  if (properties?.length === 0) return {}
  const { styles } = view.current
  const style = styles.get(element)!
  const names = new Set(
    properties?.map((key) => key.trim()).map((key) => (key.startsWith("--") ? key : key.toLowerCase())),
  )
  const nodes: Element[] = []
  for (let node: Element | null = element; node; node = node.parentElement) nodes.push(node)
  const records = new Map<Element, Map<string, Candidate[]>>()
  for (const node of nodes) records.set(node, new Map())

  // Rerun the same matcher, cascade and expansion only on this element and its
  // ancestors. Other snapshots share styles and never retain declaration traces.
  computeStyles(view.document, view.viewport, view.assets.sheets, {
    path: new Set(nodes.toReversed()),
    record(node, origin, declaration, name, expanded, invalid) {
      if (properties && !names.has(name)) return
      if (node === element || inherits(name)) names.add(name)
      const byName = records.get(node)!
      const list = byName.get(name) ?? []
      list.push({ element: node, origin, declaration, expanded, invalid })
      byName.set(name, list)
    },
  })

  const source = sources(view)
  function describe(item: Candidate, winning = false): DeclarationTrace {
    const { origin, declaration, element: owner, expanded, invalid } = item
    const rule = typeof origin === "object" ? origin.source : undefined
    const ua = origin === "user-agent" || origin === "hidden"
    const { A, B, C } = typeof origin === "object" ? origin.specificity : { A: 0, B: 0, C: 0 }
    const result: DeclarationTrace = {
      origin: ua ? "user-agent" : origin === "presentation" ? "presentation" : rule ? "stylesheet" : "inline",
      selector: rule?.selector ?? (origin === "hidden" ? "input[type=hidden]" : ua ? owner.localName : null),
      property: declaration.prop,
      value: declaration.value,
      important: !!declaration.important,
      resolved: invalid ? null : (expanded ?? null),
      specificity: rule ? [A, B, C] : [0, 0, 0],
      source: source(item),
    }
    if (rule?.layer) result.layer = rule.layer
    if (invalid) result.invalidAtComputedValueTime = true
    const computed = styles.get(owner)!
    for (const match of references(declaration.value)) {
      if (match[1]) (result.variables ??= {})[match[1]] = computed[match[1]] ?? null
    }
    if (declaration.prop.startsWith("--")) {
      if (winning) {
        result.resolved = computed[declaration.prop] ?? null
        if (result.resolved === null && result.variables) result.invalidAtComputedValueTime = true
      } else if (result.variables) {
        result.resolved = variables(computed, new Map()).resolve(declaration.value) ?? null
      }
    }
    return result
  }

  function trace(name: string): PropertyTrace {
    const result: PropertyTrace = {
      computed: Object.hasOwn(style, name) ? style[name] : null,
      winner: null,
      overridden: [],
      invalid: [],
    }
    let winner: Candidate | undefined
    for (const node of nodes) {
      const list = ordered(records.get(node)!.get(name) ?? [])
      const valid = list.filter(({ expanded }) => expanded !== undefined)
      if (!winner) {
        for (const item of list) if (item.expanded === undefined) result.invalid.push(describe(item))
      }
      if (!valid.length) {
        if (!inherits(name)) break
        continue
      }
      if (node !== element) result.inheritedFrom = describeElement(node)
      if (!winner) {
        winner = valid[0]
        result.winner = describe(winner, true)
        result.overridden = valid.slice(1).map((item) => describe(item))
      }
      const current = supplier(valid)
      const value = current?.expanded?.trim().toLowerCase()
      if (
        value !== "inherit" &&
        !(
          inherits(name) &&
          (!current || value === "unset" || value === "revert" || value === "revert-layer")
        ) &&
        !(name === "color" && value === "currentcolor")
      ) {
        if (current && current !== winner) result.suppliedBy = describe(current, true)
        break
      }
      if (node.parentElement) result.inheritedFrom = describeElement(node.parentElement)
    }
    return result
  }

  return Object.fromEntries(Array.from(names, (name) => [name, trace(name)]))
}
