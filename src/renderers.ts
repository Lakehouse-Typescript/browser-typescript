import { createRequire } from "node:module"

// Page.screenshot and the canvas APIs are synchronous. Node caches these
// modules after the first use, keeping native-only pages light.
const require = createRequire(import.meta.url)

export function loadCanvas(): typeof import("./canvas/index.js") {
  return require("./canvas/index.js")
}
export function loadSkia(): typeof import("./skia/index.js") {
  return require("./skia/index.js")
}
export function loadSVG(): typeof import("./svg/index.js") {
  return require("./svg/index.js")
}
export function loadPDF(): typeof import("./pdf/index.js") {
  return require("./pdf/index.js")
}
export function loadFonts(): typeof import("./font-loading/index.js") {
  return require("./font-loading/index.js")
}
export function loadTextLayout(): typeof import("./text-layout/index.js") {
  return require("./text-layout/index.js")
}
export function loadAnimations(): typeof import("./web-animations/index.js") {
  return require("./web-animations/index.js")
}
