import type { Style } from "./css-length.js"

type Lookup = (name: string) => string | undefined

export function references(value: string) {
  return value.matchAll(/\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\bvar\(\s*(--[^\s,()]+)/gi)
}

// Skip quoted text and match balanced arguments so nested fallbacks keep their own commas.
function substitute(value: string, lookup: Lookup, depth = 0): string | undefined {
  if (depth > 64) return undefined
  const tokens = /\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\bvar\(|[(),]/gi
  let out = "",
    from = 0,
    start = 0,
    nesting = 0,
    comma = -1
  for (const match of value.matchAll(tokens)) {
    const token = match[0].toLowerCase()
    if (!nesting) {
      if (token !== "var(") continue
      out += value.slice(from, match.index)
      start = match.index + 4
      comma = -1
      nesting = 1
    } else if (token === "var(" || token === "(") {
      nesting++
    } else if (token === "," && nesting === 1 && comma === -1) {
      comma = match.index
    } else if (token === ")" && --nesting === 0) {
      const name = value.slice(start, comma === -1 ? match.index : comma).trim()
      if (!/^--[^\s,()]+$/.test(name)) return undefined
      const replacement =
        lookup(name) ??
        (comma < 0 ? undefined : substitute(value.slice(comma + 1, match.index).trim(), lookup, depth + 1))
      if (replacement === undefined || out.length + replacement.length > 65536) return undefined
      out += replacement
      from = match.index + 1
    }
  }
  return nesting ? undefined : out + value.slice(from)
}

/** Custom properties inherit their substituted values, so child overrides leave parent aliases intact. */
export function variables(parent: Style, declarations: Map<string, string>) {
  const values: Record<string, string> = Object.create(null)
  for (const name in parent) if (name.startsWith("--")) values[name] = parent[name]
  const active = new Set<string>()
  const invalid = new Set<string>()
  function lookup(name: string): string | undefined {
    if (active.has(name)) {
      let cycle = false
      for (const key of active) {
        if (key === name) cycle = true
        if (cycle) invalid.add(key)
      }
      return undefined
    }
    const raw = declarations.get(name)
    if (raw === undefined) return values[name]
    if (active.size > 64) return undefined
    active.add(name)
    // Even an unused fallback creates a dependency for CSS cycle detection.
    for (const match of references(raw)) if (match[1]) lookup(match[1])
    const result = /^(inherit|unset|revert|revert-layer)\s*$/i.test(raw)
      ? parent[name]
      : /^initial\s*$/i.test(raw)
        ? undefined
        : substitute(raw, lookup)
    active.delete(name)
    declarations.delete(name)
    if (result === undefined || invalid.has(name)) delete values[name]
    else values[name] = result
    return values[name]
  }
  for (const name of declarations.keys()) lookup(name)
  return { values, resolve: (value: string) => substitute(value, lookup) }
}
