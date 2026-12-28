import { createCanvas } from "@napi-rs/canvas"
import type { View } from "./view.js"
import { length } from "./style.js"

const sample = createCanvas(1, 1).getContext("2d")
function color(value: string) {
  sample.clearRect(0, 0, 1, 1)
  sample.fillStyle = "transparent"
  sample.fillStyle = value
  sample.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = sample.getImageData(0, 0, 1, 1).data
  if (a === 255) return "rgb(" + [r, g, b].join(", ") + ")"
  return "rgba(" + [r, g, b, Math.round((a / 255) * 1000) / 1000].join(", ") + ")"
}
const px = (n: number) => Number(n.toFixed(4)) + "px"

// Share the engine's cascade and geometry with host code using the DOM APIs.
// The DOM implementation supplies the CSSStyleDeclaration interface and any
// properties outside our layout model.
export function installStyle(view: View) {
  const window = view.document.defaultView!
  const native = window.getComputedStyle.bind(window)
  window.getComputedStyle = (element, pseudo) => {
    const original = native(element, pseudo)
    if (pseudo || !element.isConnected || element.ownerDocument !== view.document) return original
    function read(name: string) {
      const { styles, boxes } = view.current
      const style = styles.get(element)
      if (!style || !Object.hasOwn(style, name)) return original.getPropertyValue(name)
      const value = style[name]
      const box = boxes.get(element)?.[0]
      if ((name === "width" || name === "height") && box && (style.display !== "inline" || box.image)) {
        return px(style["box-sizing"] === "border-box" ? box[name] : box.content[name])
      }
      if (name === "line-height" && Number.isFinite(Number(value)))
        return px(Number(value) * parseFloat(style["font-size"]))
      if (name === "color" || (name.endsWith("-color") && !name.startsWith("--"))) return color(value)
      if (/^(?:margin|padding)-(?:left|right|top|bottom)$/.test(name) && value !== "auto") {
        const parent = element.parentElement && boxes.get(element.parentElement)?.[0]
        return px(length(value, parent?.content.width ?? view.viewport.width, style, view.viewport))
      }
      return value
    }
    return new Proxy(original, {
      get(target, key) {
        if (key === "getPropertyValue")
          return (name: string) => read(name.startsWith("--") ? name : name.toLowerCase())
        if (
          typeof key === "string" &&
          key in target &&
          typeof Reflect.get(target, key, target) === "string" &&
          key !== "cssText" &&
          !/^\d/.test(key)
        ) {
          return read(key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()))
        }
        const result = Reflect.get(target, key, target)
        return typeof result === "function" ? result.bind(target) : result
      },
    })
  }
  const proto = window.CSSStyleSheet.prototype
  const { insertRule, deleteRule } = proto
  function update(sheet: CSSStyleSheet) {
    const node = sheet.ownerNode
    if (node instanceof window.HTMLStyleElement) {
      view.assets.sheets.set(node, Array.from(sheet.cssRules, (r) => r.cssText).join("\n"))
      view.invalidate()
    }
  }
  proto.insertRule = function (rule, index) {
    const position = insertRule.call(this, rule, index)
    update(this)
    return position
  }
  proto.deleteRule = function (index) {
    deleteRule.call(this, index)
    update(this)
  }
}
