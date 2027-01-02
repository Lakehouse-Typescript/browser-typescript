import { PDFDocument } from "pdf-lib"
import { assertPreview } from "./assert-preview.mjs"
import { deepEqual, equal, match, ok } from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const cwd = mkdtempSync(join(tmpdir(), "browser-typescript-consumer-"))
const run = (file, args, input) => execFileSync(file, args, { cwd, input, maxBuffer: 16 * 1024 * 1024 })
const bin = (name) => join(cwd, "node_modules/.bin", name)
const json = (file, data) => writeFileSync(join(cwd, file), JSON.stringify(data))

try {
  const [tar] = JSON.parse(
    execFileSync("npm", ["pack", "--silent", "--json", "--pack-destination", cwd], { encoding: "utf8" }),
  )
  const files = new Set(tar.files.map((file) => file.path))
  const expected = [
    "package.json",
    "LICENSE",
    "README.md",
    "GUIDE.md",
    "FEATURES.md",
    "WPT.md",
    "dist/index.js",
    "dist/index.d.ts",
    "dist/cli.js",
    "fonts/OFL.txt",
    "examples/guide.html",
    "examples/guide.png",
    "examples/demo.mjs",
    "examples/interactive.mjs",
    "examples/rendering.html",
    "examples/trail.png",
    "examples/rendering.mjs",
    "examples/graphics.mjs",
    "examples/graphics.html",
    "examples/crossing.png",
    "examples/advanced.mjs",
    "examples/advanced.html",
    "examples/tides.png",
    "examples/atlas.mjs",
    "examples/atlas-preview.png",
    ...["site", "tour", "places", "map", "landscapes"].map((name) => "examples/atlas/" + name + ".mjs"),
    ...["shop", "insights"].map((name) => "examples/atlas/" + name + ".html"),
    ...["planner", "shop", "insights"].flatMap((name) => [
      "examples/atlas/" + name + ".js",
      "examples/atlas/" + name + ".css",
    ]),
    "examples/space-grotesk-latin-700-normal.woff",
    "examples/Space-Grotesk-OFL.txt",
  ]
  for (const family of ["Mono", "Sans", "Serif"]) {
    for (const style of ["Regular", "Italic", "Bold", "BoldItalic"])
      expected.push(`fonts/Liberation${family}-${style}.ttf`)
  }
  for (const file of expected) ok(files.has(file), `Packaged file missing: ${file}`)
  for (const file of files)
    ok(!/^(?:src|test|scripts|node_modules|build)\//.test(file), `Unexpected package entry: ${file}`)

  json("package.json", { name: "browser-consumer", private: true, type: "module" })
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    "--prefer-offline",
    join(cwd, tar.filename),
  ])

  // Only the compiler comes from this checkout. Resolve every declaration from the tarball.
  copyFileSync("test/api.ts", join(cwd, "consumer.ts"))
  json("tsconfig.json", {
    compilerOptions: {
      strict: true,
      module: "NodeNext",
      target: "ES2023",
      verbatimModuleSyntax: true,
      lib: ["ES2023", "DOM", "DOM.Iterable"],
      types: [],
      noEmitOnError: true,
    },
    files: ["consumer.ts"],
  })
  execFileSync(resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], { cwd, stdio: "inherit" })
  const {
    html,
    viewport,
    navigation,
    box,
    links,
    text,
    png,
    scripted,
    messages,
    expression,
    evaluated,
    inspection,
    updatedPng,
  } = JSON.parse(run(process.execPath, ["consumer.js"]))
  deepEqual(box, { x: 0, y: 0, width: 120, height: 48 })
  equal(text, "Read the guide")
  deepEqual(links, [{ text, href: "https://example.test/travel/#tile" }])

  const flags = [
    "--width",
    String(viewport.width),
    "--height",
    String(viewport.height),
    "--base",
    navigation.url,
  ]
  const rendered = run(bin("browser-ts"), ["render", "-", "-", ...flags, "--scale", "2"], html)
  equal(rendered.subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
  equal(rendered.readUInt32BE(16), viewport.width * 2)
  equal(rendered.readUInt32BE(20), viewport.height * 2)
  ok(rendered.equals(Buffer.from(png)), "Expected identical CLI and library PNG output")
  const info = JSON.parse(
    run(bin("browser-typescript"), ["inspect", "-", "--selector", "#tile", ...flags], scripted),
  )
  equal(info.title, "Travel notes")
  equal(info.url, navigation.url)
  deepEqual(info.viewport, viewport)
  deepEqual(info.errors, [])
  deepEqual(info.elements, [{ tag: "main", id: "tile", text, box }])
  const explained = JSON.parse(
    run(bin("browser-ts"), ["inspect", "-", "-s", "#tile", "--explain", ...flags], scripted),
  ).elements[0].inspection
  equal(explained.cascade.width.winner.value, "50%")
  deepEqual(explained.paint.visibleRect, box)
  deepEqual(JSON.parse(run(bin("browser-ts"), ["links", "-", ...flags], html)), links)
  equal(run(bin("browser-ts"), ["text", "-", "-s", "a"], html).toString().trim(), text)
  ok(run(bin("browser-ts"), ["html", "-"], html).toString().includes('<main id="tile">'))

  // Parse the entire stream so even one stray page log fails the CLI contract.
  const jsFlags = [...flags, "--javascript", "--script-timeout", "1500"]
  const traced = JSON.parse(
    run(
      bin("browser-ts"),
      ["inspect", "-", "-s", "#tile", ...jsFlags, "--property", "width", "--property", "height"],
      scripted + '<script>throw new Error("page diagnostic")</script>',
    ),
  )
  deepEqual(traced.consoleMessages, messages)
  deepEqual(messages, [{ level: "log", message: "script output" }])
  equal(traced.scriptErrors.length, 1)
  match(traced.scriptErrors[0].message, /page diagnostic/)
  equal(traced.elements[0].text, "Updated guide")
  deepEqual(traced.elements[0].inspection, inspection)
  deepEqual(Object.keys(inspection.cascade).sort(), ["height", "width"])
  equal(inspection.cascade.width.overridden[0].value, "50%")
  equal(inspection.layout.width.used, 180)
  deepEqual(inspection.paint.visibleRect, { ...box, width: 180 })

  const outputValue = JSON.parse(
    run(
      bin("browser-typescript"),
      ["evaluate", "-", ...flags, "--expression", 'console.warn("expression output"); ' + expression],
      scripted,
    ),
  )
  deepEqual(outputValue, evaluated)
  deepEqual(evaluated, { title: "Travel notes", width: 180 })
  deepEqual(JSON.parse(run(bin("browser-ts"), ["links", "-", ...jsFlags], scripted)), [
    { text: "Updated guide", href: links[0].href },
  ])
  const updated = run(
    bin("browser-ts"),
    ["render", "-", "-", ...jsFlags, "--renderer", "native", "--scale", "2"],
    scripted,
  )
  ok(updated.equals(Buffer.from(updatedPng)), "Expected clean PNG output after scripts run")
  ok(!updated.equals(rendered), "Expected a visible scripted change")
  const invalid = spawnSync(bin("browser-ts"), ["render", "-", "-", "--renderer", "invalid"], {
    cwd,
    input: html,
  })
  equal(invalid.status, 1)
  equal(invalid.stdout.length, 0)
  match(invalid.stderr.toString(), /renderer/i)

  const manifest = JSON.parse(readFileSync(join(cwd, "node_modules/browser-typescript/package.json"), "utf8"))
  for (const command of Object.keys(manifest.bin))
    equal(run(bin(command), ["--version"]).toString().trim(), tar.version)
  for (const flag of [
    "--font-loading",
    "--filters",
    "--fragmentation",
    "--svg",
    "--compositor",
    "--animations",
    "--canvas",
    "--text-layout",
    "--renderer",
  ]) {
    const args = ["render", "-", "-", flag]
    if (flag === "--renderer") args.push("skia-typescript")
    if (flag === "--text-layout") args.push("text-layout-typescript")
    equal(run(bin("browser-ts"), args, html).toString("ascii", 1, 4), "PNG", flag)
  }
  equal(run(bin("browser-ts"), ["pdf", "-", "-"], html).toString("ascii", 0, 5), "%PDF-")

  const examples = join(cwd, "node_modules/browser-typescript/examples")
  const svg = join(examples, "svg/atlas.svg")
  equal(JSON.parse(run(bin("svg-ts"), ["inspect", svg])).width, 720)
  const raster = run(bin("svg-typescript"), ["render", "-", "-", "--height", "750"], readFileSync(svg))
  equal(raster.readUInt32BE(16), 600)
  equal(raster.readUInt32BE(20), 750)
  const drawing = run(bin("pdf-ts"), [join(examples, "pdf/drawing.json"), "-"])
  equal((await PDFDocument.load(drawing)).getTitle(), "An evening on the lake")
  run(process.execPath, [join(examples, "pdf/guide.mjs"), "guide.pdf"])
  equal((await PDFDocument.load(readFileSync(join(cwd, "guide.pdf")))).getPageCount(), 2)
  const artwork = join(examples, "skia")
  run(bin("skia-ts"), ["render", join(artwork, "sunset.svg"), "scene.png", "--scale", "0.5"])
  deepEqual(JSON.parse(run(bin("skia-typescript"), ["inspect", "scene.png"])), {
    format: "PNG",
    width: 240,
    height: 160,
  })
  run(process.execPath, [join(artwork, "poster.mjs"), "poster.png"])
  await assertPreview(
    readFileSync(join(cwd, "poster.png")),
    readFileSync(join(artwork, "north-coast.png")),
    "North Coast",
  )
  if (process.argv.includes("--browser")) {
    const { checkBrowserBundle } = await import("./skia/bundle.mjs")
    await checkBrowserBundle(cwd, examples)
  }

  const guide = readFileSync(join(examples, "guide.png"))
  equal(guide.readUInt32BE(16), 1000)
  equal(guide.readUInt32BE(20), 660)
  const output = join(cwd, "reproduced.png")
  run(process.execPath, [join(examples, "demo.mjs"), output])
  await assertPreview(readFileSync(output), guide, "Guide")
  run(process.execPath, [join(examples, "interactive.mjs")])
  const progress = JSON.parse(readFileSync(join(cwd, "build/inspection.json"), "utf8"))
  equal(progress.cascade.width.winner.resolved, "50%")
  equal(progress.layout.width.used, 312)
  const interactive = readFileSync(join(cwd, "build/interactive.png"))
  equal(interactive.readUInt32BE(16), 720)
  equal(interactive.readUInt32BE(20), 400)

  console.log(
    `Verified ${tar.filename} (${tar.size} bytes), strict TypeScript imports, navigation, script evaluation, inspection, all CLI aliases, PNG and PDF output.`,
  )
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
