import { lineHeight } from "./geometry.js"
import { measure } from "./paint.js"
import type { Style } from "./style.js"
import type { ImageAsset, Viewport } from "./types.js"

export function control(el: Element) {
  if (el.localName === "select") return (el as HTMLSelectElement).selectedOptions[0]?.label ?? ""
  if (el.localName === "img") return el.getAttribute("alt") ?? ""
  if (el.localName === "textarea")
    return (el as HTMLTextAreaElement).value || el.getAttribute("placeholder") || ""
  if (el.localName !== "input") return ""
  const input = el as HTMLInputElement
  switch (input.type) {
    case "checkbox":
    case "radio":
    case "hidden":
      return ""
    case "password":
      return "•".repeat(input.value.length) || input.placeholder
    case "submit":
      return input.value || "Submit"
    case "reset":
      return input.value || "Reset"
    default:
      return input.value || input.placeholder
  }
}

export function replaced(el: Element, style: Style, image?: ImageAsset): Viewport {
  if (image) return { width: image.width, height: image.height }
  if (el.localName === "canvas") {
    const { width, height } = el as HTMLCanvasElement
    return { width, height }
  }
  const height = lineHeight(style)
  const label = control(el)
  switch (el.localName) {
    case "select": {
      let width = 0
      for (const option of (el as HTMLSelectElement).options)
        width = Math.max(width, measure(option.label, style))
      return { width: width + 20, height: height + 2 }
    }
    case "textarea":
      return {
        width: measure("0", style) * (el as HTMLTextAreaElement).cols,
        height: height * (el as HTMLTextAreaElement).rows,
      }
    case "input": {
      const input = el as HTMLInputElement
      if (/^(submit|button|reset)$/.test(input.type)) return { width: measure(label, style), height }
      return { width: measure("0", style) * input.size + 2, height }
    }
    case "img":
      return { width: measure(label, style), height: label ? height : 0 }
    default:
      return { width: 300, height: 150 }
  }
}
