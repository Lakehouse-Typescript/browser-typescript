import { strict as assert } from "node:assert"
import { assertPreview } from "./assert-preview.mjs"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
const all = process.argv.includes("--all")
const graphics = all || process.argv.includes("--graphics")
const cwd = mkdtempSync(join(tmpdir(), "browser-rendering-"))
const run = (command, args, dir = cwd) =>
  execFileSync(command, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
try {
  const packages = [
    "skia-typescript",
    "text-layout-typescript",
    "canvas-typescript",
    "pdf-typescript",
    "browser-typescript",
  ]
  if (graphics) packages.push("compositor-typescript", "svg-typescript", "web-animations-typescript")
  if (all)
    packages.push("font-loading-typescript", "filter-effects-typescript", "css-fragmentation-typescript")
  const archives = packages.map((name) => {
    const [packed] = JSON.parse(
      run("npm", ["pack", "--json", "--silent", "--pack-destination", cwd], resolve("..", name)),
    )
    assert.equal(packed.name, name)
    return join(cwd, packed.filename)
  })
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }))
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    "--prefer-offline",
    ...archives,
    "@types/node@>=22",
  ])
  run("npm", ["ls", ...packages])
  const sources = graphics ? ["rendering-consumer", "graphics-consumer"] : ["rendering-consumer"]
  if (all) sources.push("advanced-consumer")
  for (const name of sources) copyFileSync("scripts/" + name + ".ts", join(cwd, name + ".ts"))
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--target",
    "ES2023",
    "--module",
    "NodeNext",
    "--types",
    "node",
    "--noEmitOnError",
    ...sources.map((name) => name + ".ts"),
  ])
  for (const name of sources) run(process.execPath, [name + ".js"])
  run(process.execPath, ["node_modules/browser-typescript/examples/rendering.mjs"])
  const png = readFileSync(join(cwd, "build/trail.png"))
  await assertPreview(
    png,
    readFileSync(join(cwd, "node_modules/browser-typescript/examples/trail.png")),
    "Trail",
  )
  assert.equal(png.readUInt32BE(16), 960)
  assert.equal(png.readUInt32BE(20), 680)
  const extracted = run("pdftotext", ["-layout", "build/trail.pdf", "-"])
  assert.match(extracted, /Passo del Lago/)
  assert.match(extracted, /2321 m/)
  assert.match(run("pdfinfo", ["-url", "build/trail.pdf"]), /https:\/\/www.openstreetmap.org\//)
  if (graphics) {
    run(process.execPath, ["node_modules/browser-typescript/examples/graphics.mjs"])
    const preview = readFileSync(join(cwd, "node_modules/browser-typescript/examples/crossing.png"))
    await assertPreview(
      readFileSync(join(cwd, "build/crossing-3000.png")),
      preview,
      "build/crossing-3000.png",
    )
    const file = "build/crossing.pdf"
    assert.match(run("pdftotext", ["-layout", file, "-"]), /The lake crossing/)
    assert.match(run("pdfinfo", ["-url", file]), /https:\/\/www.openstreetmap.org\//)
    assert.doesNotMatch(run("pdfimages", ["-list", file]), /^\s*\d+\s+\d+\s+/m)
    run("node_modules/.bin/browser-ts", [
      "render",
      "node_modules/browser-typescript/examples/graphics.html",
      "build/cli.png",
      "--graphics",
      "--width",
      "960",
      "--height",
      "658",
      "--time",
      "3000",
      "--renderer",
      "skia-typescript",
      "--text-layout",
      "text-layout-typescript",
      "--javascript",
    ])
    await assertPreview(readFileSync(join(cwd, "build/cli.png")), preview, "build/cli.png")
  }
  if (all) {
    run(process.execPath, ["node_modules/browser-typescript/examples/advanced.mjs"])
    const tides = readFileSync(join(cwd, "node_modules/browser-typescript/examples/tides.png"))
    await assertPreview(readFileSync(join(cwd, "build/tides.png")), tides, "build/tides.png")
    const journal = "build/tides-print.pdf"
    assert.match(run("pdfinfo", [journal]), /^Pages:\s+2$/m)
    assert.match(run("pdffonts", [journal]), /SpaceGrotesk-Bold/)
    assert.match(run("pdftotext", ["-layout", journal, "-"]), /The turning tide[\s\S]*Reading the water/)
    run(process.execPath, ["node_modules/browser-typescript/examples/atlas.mjs"])
    const atlas = readFileSync(join(cwd, "node_modules/browser-typescript/examples/atlas-preview.png"))
    await assertPreview(readFileSync(join(cwd, "build/atlas/planner.png")), atlas, "build/atlas/planner.png")
    const trip = "build/atlas/itinerary.pdf"
    assert.match(run("pdfinfo", [trip]), /^Pages:\s+1$/m)
    assert.match(
      run("pdftotext", ["-layout", trip, "-"]),
      /4 stops · CHF 102[\s\S]*Day 2[\s\S]*Harder Kulm[\s\S]*Day 3/,
    )
    const cli = "node_modules/.bin/browser-ts"
    const size = ["--width", "320", "--height", "100"]
    run(cli, [
      "render",
      "advanced.html",
      "advanced-cli.png",
      "--advanced-rendering",
      "--renderer",
      "skia-typescript",
      ...size,
    ])
    assert.ok(
      readFileSync(join(cwd, "advanced-cli.png")).equals(readFileSync(join(cwd, "advanced.png"))),
      "CLI and library PNGs must match",
    )
    const individual = ["--font-loading", "--filters", "--fragmentation", ...size]
    run(cli, ["pdf", "advanced.html", "advanced-cli.pdf", ...individual])
    assert.match(run("pdffonts", ["advanced-cli.pdf"]), /LiberationMono/)
    assert.match(run("pdftotext", ["-layout", "advanced-cli.pdf", "-"]), /Alpha\s+Echo/)
    assert.match(run("pdfimages", ["-list", "advanced-cli.pdf"]), /^\s*\d+\s+\d+\s+image\s+/m)
    const result = JSON.parse(
      run(cli, [
        "evaluate",
        "advanced.html",
        ...individual,
        "--javascript",
        "--expression",
        "(async()=>[(await document.fonts.ready).size,(await document.fonts.load('16px Atlas'))[0].family,document.getElementById('echo').getBoundingClientRect().x])()",
      ]),
    )
    assert.deepEqual(result, [1, "Atlas", 170])
  }
  console.log(
    "Verified " +
      packages.length +
      " archives in one application, including strict TypeScript, the installed demos, PNG and searchable PDF.",
  )
} catch (error) {
  if (error.stdout) console.error(error.stdout)
  throw error
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
