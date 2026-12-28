import type { Viewport } from "./public.js"
export type { Viewport } from "./public.js"

export type Style = Readonly<Record<string, string>>

// Keep the root font with each snapshot. A later reflow can use a different root size.
export const rootFonts = new WeakMap<Style, number>()

const absolute: Record<string, number> = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 4 / 3,
  pc: 16,
}

function factor(unit: string, basis: number, style: Style, viewport: Viewport) {
  if (!unit) return 1
  if (unit === "%") return basis / 100
  if (Object.hasOwn(absolute, unit)) return absolute[unit]
  const font = parseFloat(style["font-size"] ?? "16px")
  switch (unit) {
    case "em":
      return font
    case "rem":
      return rootFonts.get(style) ?? 16
    case "ch":
    case "ex":
      return font * 0.5
    case "lh": {
      const height = style["line-height"] ?? "normal"
      if (height === "normal") return font * 1.2
      return height.endsWith("px") ? parseFloat(height) : Number(height) * font
    }
    case "vw":
    case "svw":
    case "lvw":
    case "dvw":
    case "vi":
      return viewport.width / 100
    case "vh":
    case "svh":
    case "lvh":
    case "dvh":
    case "vb":
      return viewport.height / 100
    case "vmin":
    case "svmin":
    case "lvmin":
    case "dvmin":
      return Math.min(viewport.width, viewport.height) / 100
    case "vmax":
    case "svmax":
    case "lvmax":
    case "dvmax":
      return Math.max(viewport.width, viewport.height) / 100
    default:
      return NaN
  }
}

const simple = /^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)([a-z]+|%)?$/

/** Resolve a CSS length in pixels, using the containing dimension for percentages. */
export function length(
  value: string | undefined,
  basis: number,
  style: Style,
  viewport: Viewport,
  fallback = 0,
): number {
  if (value === "0px" || value === "0") return 0
  if (value == null || value === "auto" || value === "none" || value === "normal") return fallback
  const source = value.trim().toLowerCase()
  const single = simple.exec(source)
  if (single) {
    const pixels = Number(single[1]) * factor(single[2] ?? "", basis, style, viewport)
    return Number.isFinite(pixels) ? pixels : fallback
  }
  if (!/^(?:calc|min|max|clamp)\(/.test(source)) return fallback

  // Parse CSS math directly so nested calculations can mix percentages and viewport units.
  const token = /\s*(?:(\d*\.?\d+(?:e[+-]?\d+)?)([a-z]+|%)?|([a-z]+)|(.))/y
  let cursor = 0
  function next() {
    token.lastIndex = cursor
    const match = token.exec(source)
    if (!match) {
      cursor = source.length
      return ""
    }
    cursor = token.lastIndex
    if (match[1]) return Number(match[1]) * factor(match[2] ?? "", basis, style, viewport)
    return match[3] ?? match[4]
  }
  let current = next()
  function take(symbol: string) {
    if (current !== symbol) return false
    current = next()
    return true
  }
  function primary(depth: number): number {
    if (depth > 64) return NaN
    if (take("-")) return -primary(depth + 1)
    if (take("+")) return primary(depth + 1)
    const item = current
    current = next()
    if (typeof item === "number") return item
    if (item !== "(" && !take("(")) return NaN
    const args = [sum(depth + 1)]
    while (take(",")) args.push(sum(depth + 1))
    if (!take(")")) return NaN
    switch (item) {
      case "(":
      case "calc":
        return args.length === 1 ? args[0] : NaN
      case "min":
        return args.reduce((a, b) => Math.min(a, b))
      case "max":
        return args.reduce((a, b) => Math.max(a, b))
      case "clamp":
        return args.length === 3 ? Math.max(args[0], Math.min(args[1], args[2])) : NaN
      default:
        return NaN
    }
  }
  function product(depth: number) {
    let result = primary(depth)
    while (current === "*" || current === "/") {
      if (take("*")) result *= primary(depth)
      else {
        take("/")
        result /= primary(depth)
      }
    }
    return result
  }
  function sum(depth: number) {
    let result = product(depth)
    while (current === "+" || current === "-") {
      if (take("+")) result += product(depth)
      else {
        take("-")
        result -= product(depth)
      }
    }
    return result
  }
  const pixels = sum(0)
  return current === "" && Number.isFinite(pixels) ? pixels : fallback
}
