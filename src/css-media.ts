import { list } from "postcss"
import { length, type Viewport } from "./css-length.js"

const nativeQueries = new WeakMap<Window, Window["matchMedia"]>()

/** Keep each DOM's MediaQueryList objects live across resizes, using its own event constructors. */
export function installMedia(window: Window, viewport: () => Viewport): void {
  if (nativeQueries.has(window)) return
  const native = window.matchMedia.bind(window)
  nativeQueries.set(window, native)
  const observed = new Map<WeakRef<MediaQueryList>, boolean>()
  const cleanup = new FinalizationRegistry<WeakRef<MediaQueryList>>((ref) => observed.delete(ref))
  window.matchMedia = (query) => {
    const result = native(query)
    const media = result.media
    Object.defineProperty(result, "matches", {
      configurable: true,
      get: () => matchesMedia(media, viewport(), window.document),
    })
    const ref = new WeakRef(result)
    observed.set(ref, result.matches)
    cleanup.register(result, ref)
    return result
  }
  window.addEventListener("resize", () => {
    const view = window.document.defaultView
    if (!view) return
    for (const [ref, previous] of observed) {
      const target = ref.deref()
      if (!target) {
        observed.delete(ref)
        continue
      }
      const matches = target.matches
      if (matches === previous) continue
      observed.set(ref, matches)
      target.dispatchEvent(new view.MediaQueryListEvent("change", { media: target.media, matches }))
    }
  })
}

function compare(a: number, op: string, b: number) {
  switch (op) {
    case "<":
      return a < b
    case "<=":
      return a <= b
    case ">":
      return a > b
    case ">=":
      return a >= b
    default:
      return a === b
  }
}

/** Media queries use the initial font size, even when html specifies a different font. */
export function matchesMedia(
  query: string,
  viewport: Viewport,
  document: Document,
  medium: "screen" | "print" = "screen",
): boolean {
  const features: Record<string, number> = {
    width: viewport.width,
    height: viewport.height,
    "aspect-ratio": viewport.width / viewport.height,
  }
  function operand(token: string): number {
    if (Object.hasOwn(features, token)) return features[token]
    const ratio = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(token)
    if (ratio) return Number(ratio[1]) / Number(ratio[2])
    return length(token, 0, {}, viewport, NaN)
  }
  function condition(input: string, depth = 0): boolean {
    if (depth > 32) return false
    const tokens = list.space(input)
    if (tokens[0] === "only") tokens.shift()
    if (tokens[0] === "not" && !tokens[1]?.startsWith("("))
      return !condition(tokens.slice(1).join(" "), depth + 1)
    for (const op of ["or", "and"]) {
      const i = tokens.indexOf(op)
      if (i > 0) {
        const a = condition(tokens.slice(0, i).join(" "), depth + 1)
        const b = condition(tokens.slice(i + 1).join(" "), depth + 1)
        return op === "or" ? a || b : a && b
      }
    }
    if (tokens[0] === "not") return !condition(tokens.slice(1).join(" "), depth + 1)
    if (tokens.length !== 1) return false
    const token = tokens[0]
    if (token === "all" || token === medium) return true
    if (!token.startsWith("(") || !token.endsWith(")")) return false
    const body = token.slice(1, -1).trim()
    if (body.startsWith("(") || body.startsWith("not ")) return condition(body, depth + 1)
    if (/^orientation\s*:/.test(body)) {
      return body.split(":")[1].trim() === (viewport.width > viewport.height ? "landscape" : "portrait")
    }
    const plain = /^(?:(min|max)-)?(width|height|aspect-ratio)\s*:\s*(.+)$/.exec(body)
    if (plain)
      return compare(
        features[plain[2]],
        plain[1] === "min" ? ">=" : plain[1] === "max" ? "<=" : "=",
        operand(plain[3]),
      )
    if (Object.hasOwn(features, body)) return features[body] > 0
    const parts = body.split(/\s*(<=|>=|=|<|>)\s*/)
    if ((parts.length === 3 || parts.length === 5) && parts.some((p) => Object.hasOwn(features, p))) {
      return (
        compare(operand(parts[0]), parts[1], operand(parts[2])) &&
        (parts.length === 3 || compare(operand(parts[2]), parts[3], operand(parts[4])))
      )
    }
    // Non-viewport features such as color scheme and resolution come from the DOM environment.
    const view = document.defaultView
    if (!view) return false
    const match = nativeQueries.get(view) ?? view.matchMedia
    return match?.call(view, token).matches ?? false
  }
  return !query.trim() || list.comma(query.toLowerCase()).some((item) => condition(item))
}
