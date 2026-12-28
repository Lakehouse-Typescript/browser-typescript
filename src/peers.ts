import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
type Name =
  | "skia-typescript"
  | "canvas-typescript"
  | "text-layout-typescript"
  | "pdf-typescript"
  | "svg-typescript"
  | "compositor-typescript"
  | "web-animations-typescript"
  | "filter-effects-typescript"
  | "font-loading-typescript"
  | "css-fragmentation-typescript"

// Keep the core install independent. Load a peer only when its feature is used.
export function peer<T>(name: Name): T {
  try {
    require.resolve(name)
  } catch {
    throw new Error("Install the optional " + name + " peer to use this feature")
  }
  return require(name)
}
