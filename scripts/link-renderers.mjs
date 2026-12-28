import { access, realpath, symlink } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { relative, dirname } from "node:path"

const names = ["skia-typescript", "text-layout-typescript", "canvas-typescript", "pdf-typescript"]
const all = process.argv.includes("--all")
if (all || process.argv.includes("--graphics"))
  names.push("compositor-typescript", "svg-typescript", "web-animations-typescript")
if (all) names.push("filter-effects-typescript", "font-loading-typescript", "css-fragmentation-typescript")
for (const name of names) {
  const source = fileURLToPath(new URL("../../" + name, import.meta.url))
  const target = fileURLToPath(new URL("../node_modules/" + name, import.meta.url))
  await access(source + "/dist/index.js").catch(() => {
    throw new Error("Build " + name + " before linking the rendering packages")
  })
  const installed = await realpath(target).catch((error) => {
    if (error.code !== "ENOENT") throw error
  })
  if (installed && installed !== (await realpath(source)))
    throw new Error("Another copy is already installed at " + target)
  if (!installed)
    await symlink(
      process.platform === "win32" ? source : relative(dirname(target), source),
      target,
      "junction",
    )
  console.log(name, "→", source)
}
