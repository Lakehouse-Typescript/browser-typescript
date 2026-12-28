import type { Style } from "./style.js"
import { imageSize } from "image-size"

function absolute(value: string | null) {
  const parsed = value?.trim().match(/^([0-9.]+(?:e[+-]?\d+)?)(px|pt|pc|in|cm|mm|em|ex)?$/i)
  if (!parsed) return
  const units: Record<string, number> = {
    px: 1,
    pt: 96 / 72,
    pc: 16,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    em: 16,
    ex: 8,
  }
  return Number(parsed[1]) * units[parsed[2]?.toLowerCase() ?? "px"]
}

function svgSize(svg: Element) {
  let width = absolute(svg.getAttribute("width"))
  let height = absolute(svg.getAttribute("height"))
  const bounds = svg
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  if (bounds?.length === 4 && bounds[2] > 0 && bounds[3] > 0) {
    const ratio = bounds[2] / bounds[3]
    width ??= height !== undefined ? height * ratio : Math.min(300, 150 * ratio)
    height ??= width / ratio
  }
  return { width: Math.round(width ?? 300), height: Math.round(height ?? 150) }
}

// Give the rasterizer explicit dimensions. Nested references stay inside this SVG,
// so even the decoder's own resource handling follows the page's loading policy.
export function prepareImage(
  bytes: Uint8Array,
  document: Document,
  inline?: Element,
  styles?: Map<Element, Style>,
) {
  let svg = inline?.cloneNode(true) as Element | undefined
  const view = document.defaultView
  if (!svg && view && /^\s*</.test(new TextDecoder().decode(bytes.subarray(0, 512)))) {
    const xml = new TextDecoder().decode(bytes)
    if (/<!ENTITY/i.test(xml)) throw new Error("Unsupported SVG entity declaration")
    svg = new view.DOMParser().parseFromString(xml, "image/svg+xml").documentElement
    if (svg.localName !== "svg") throw new Error("Invalid SVG document")
  }

  if (!svg || !view) {
    const { width, height, type } = imageSize(bytes)
    if (type === "svg") throw new Error("Invalid SVG document")
    return { bytes, width, height }
  }
  if (inline && styles) {
    // Materialize page CSS (including sampled keyframes) on a private clone.
    // Presentation attributes on the live DOM remain available to the next frame.
    const source = [inline, ...inline.querySelectorAll("*")]
    const copies = [svg, ...svg.querySelectorAll("*")]
    for (const [index, element] of source.entries()) {
      const style = styles.get(element)
      if (!style) continue
      const clone = copies[index] as SVGElement
      if (!clone.style) continue
      for (const key of [
        "fill",
        "fill-opacity",
        "fill-rule",
        "stroke",
        "stroke-width",
        "stroke-opacity",
        "stroke-dasharray",
        "stroke-linecap",
        "stroke-linejoin",
        "stop-color",
        "stop-opacity",
      ]) {
        if (style[key]) clone.style.setProperty(key, style[key])
      }
      if (index === 0) {
        // The outer element already participates in HTML transforms and opacity.
        for (const key of ["transform", "translate", "rotate", "scale", "opacity"])
          clone.style.removeProperty(key)
        if (!clone.hasAttribute("color")) clone.setAttribute("color", style.color)
      } else {
        const parent = element.parentElement && styles.get(element.parentElement)
        if (style.color !== parent?.color) clone.style.setProperty("color", style.color)
        if (style.opacity !== "1") clone.style.setProperty("opacity", style.opacity)
        if (style.display === "none") clone.style.setProperty("display", "none")
        if (style.visibility !== parent?.visibility) clone.style.setProperty("visibility", style.visibility)
      }
    }
  }
  for (const item of svg.querySelectorAll("script, image, feImage, foreignObject")) item.remove()
  for (const item of svg.querySelectorAll("*")) {
    for (const attr of [...item.attributes]) {
      if (attr.localName === "href" && !attr.value.trim().startsWith("#")) item.removeAttributeNode(attr)
    }
  }
  const { width, height } = svgSize(svg)
  svg.setAttribute("width", String(width))
  svg.setAttribute("height", String(height))
  return { bytes: Buffer.from(new view.XMLSerializer().serializeToString(svg)), width, height, svg: true }
}
