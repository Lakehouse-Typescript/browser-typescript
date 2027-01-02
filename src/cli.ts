#!/usr/bin/env node
import { createRequire } from "node:module"
import { parseArgs } from "node:util"
import { dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { realpath, writeFile } from "node:fs/promises"
import type { Renderer, PDFOptions } from "./public.js"
import type { ResourceOptions } from "./resource-options.js"

const invokedName = process.argv[1]?.split(/[\\/]/).pop()
const cliName = invokedName === "browser-typescript" ? invokedName : "browser-ts"

const help =
  `Usage: ${cliName} <command> <file | URL | -> [output] [options]\n` +
  "\n" +
  "  pdf          Write a searchable PDF to output (or - for stdout)\n" +
  "  render       Write a PNG screenshot to output (or - for stdout)\n" +
  "  inspect      Print page information and matching element boxes as JSON\n" +
  "  evaluate     Run --expression in an isolated page and print the JSON result\n" +
  "  text         Print rendered text\n" +
  "  links        Print link labels and resolved URLs as JSON\n" +
  "  html         Print the parsed HTML document\n" +
  "\n" +
  "  --width, -w <px>        Viewport width (1280)\n" +
  "  --height, -h <px>       Viewport height (720)\n" +
  "  --format <paper>        PDF paper size (document, A4 or Letter)\n" +
  "  --margin <points>       PDF margin on every side (0)\n" +
  "  --media <type>          PDF CSS medium (print or screen)\n" +
  "  --text-layout <name>    native (default) or text-layout-typescript\n" +
  "  --canvas                Enable the Canvas 2D API on HTML canvases\n" +
  "  --advanced-rendering    Enable filters, web fonts and fragmentation\n" +
  "  --filters               Apply CSS filters to element groups\n" +
  "  --font-loading          Load CSS @font-face resources\n" +
  "  --fragmentation         Lay out columns and paginated print content\n" +
  "  --graphics              Enable 2D transforms, SVG and animations\n" +
  "  --compositor            Enable CSS 2D transforms and transformed hit tests\n" +
  "  --svg                   Enable SVG rendering for vector images\n" +
  "  --animations            Enable the animation timeline\n" +
  "  --time <ms>             Seek animations before output\n" +
  "  --scale <number>        PNG pixel ratio (1)\n" +
  "  --full-page             Capture scrollable content\n" +
  "  --background <color>    Canvas color (white)\n" +
  "  --renderer <name>       native (default) or skia-typescript\n" +
  "  --javascript            Enable isolated classic scripts and event handlers\n" +
  "  --script-timeout <ms>   JavaScript execution time per turn (1000)\n" +
  "  --expression <code>     JavaScript source for evaluate\n" +
  "  --explain               Include CSS, layout and paint details in inspect\n" +
  "  --property <name>       Trace a CSS property in inspect (repeatable)\n" +
  "  --selector, -s <css>    Limit inspect or text to matching elements\n" +
  "  --base <url>            Base URL for HTML on stdin\n" +
  "  --assets <policy>       same-origin (default), all, or none\n" +
  "  --timeout <ms>          Request timeout (15000)\n" +
  "  --help                  Show this help (-h when used alone)\n" +
  "  --version               Print the installed version\n" +
  "\nExamples:\n" +
  `  ${cliName} text index.html --selector main\n` +
  `  ${cliName} render index.html page.png -w 1280 -h 720\n`

async function stdin() {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of process.stdin) {
    total += chunk.length
    if (total > 8 * 1024 * 1024) throw new RangeError("Input exceeds 8 MiB")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString("utf8")
}

async function main() {
  if (process.argv.length === 3 && process.argv[2] === "-h") {
    process.stdout.write(help)
    return
  }
  if (process.argv.length === 3 && process.argv[2] === "--version") {
    const { version } = createRequire(import.meta.url)("../package.json") as { version: string }
    console.log(version)
    return
  }
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean" },
      javascript: { type: "boolean" },
      explain: { type: "boolean" },
      expression: { type: "string" },
      property: { type: "string", multiple: true },
      renderer: { type: "string" },
      canvas: { type: "boolean" },
      graphics: { type: "boolean" },
      "advanced-rendering": { type: "boolean" },
      filters: { type: "boolean" },
      "font-loading": { type: "boolean" },
      fragmentation: { type: "boolean" },
      compositor: { type: "boolean" },
      svg: { type: "boolean" },
      animations: { type: "boolean" },
      time: { type: "string" },
      "text-layout": { type: "string" },
      format: { type: "string" },
      margin: { type: "string" },
      media: { type: "string" },
      "script-timeout": { type: "string" },
      width: { type: "string", short: "w" },
      height: { type: "string", short: "h" },
      scale: { type: "string" },
      background: { type: "string" },
      "full-page": { type: "boolean" },
      selector: { type: "string", short: "s" },
      base: { type: "string" },
      assets: { type: "string" },
      timeout: { type: "string" },
    },
  })
  const [command, input, output] = positionals
  if (values.help || !command) {
    process.stdout.write(help)
    return
  }
  if (!["pdf", "render", "inspect", "text", "links", "html", "evaluate"].includes(command))
    throw new Error("Unknown command " + command)
  const writesFile = command === "render" || command === "pdf"
  if (!input || positionals.length !== (writesFile ? 3 : 2))
    throw new Error("Expected " + command + " <input>" + (writesFile ? " <output>" : ""))
  if (values.selector && !["text", "inspect"].includes(command))
    throw new Error("--selector applies to inspect and text")
  if (command !== "inspect" && (values.explain || values.property))
    throw new Error("Trace options apply to inspect")
  if ((command === "evaluate") !== (values.expression !== undefined))
    throw new Error("Use evaluate with --expression")
  const enableScripts = values.javascript || command === "evaluate"
  if (values["script-timeout"] && !enableScripts)
    throw new Error("Use --script-timeout with --javascript or evaluate")
  if (values.base && input !== "-") throw new Error("--base applies to stdin")
  if (
    command !== "pdf" &&
    (values.format !== undefined || values.margin !== undefined || values.media !== undefined)
  )
    throw new Error("Paper and media options apply to pdf")
  if (!writesFile && values.background !== undefined)
    throw new Error("--background applies to render and pdf")
  if (command !== "render" && (values.scale || values["full-page"] || values.renderer))
    throw new Error("Image options apply to render")
  const url =
    input === "-" ? undefined : /^[a-z][\w+.-]*:/i.test(input) ? new URL(input) : pathToFileURL(input)
  let fileRoot: string | undefined
  if (url?.protocol === "file:") fileRoot = dirname(await realpath(fileURLToPath(url)))
  const { Page } = await import("./browser.js")
  const page = new Page({
    viewport: { width: Number(values.width ?? 1280), height: Number(values.height ?? 720) },
    javaScript: enableScripts ? { timeoutMs: Number(values["script-timeout"] ?? 1000) } : false,
    renderer: values.renderer as Renderer | undefined,
    canvas: values.canvas,
    graphics: values.graphics,
    advancedRendering: values["advanced-rendering"],
    filters: values.filters,
    fontLoading: values["font-loading"],
    fragmentation: values.fragmentation,
    compositor: values.compositor,
    svg: values.svg,
    animations: values.time !== undefined || values.animations,
    textLayout: values["text-layout"] as "native" | "text-layout-typescript" | undefined,
    subresources: values.assets as ResourceOptions["subresources"],
    timeout: Number(values.timeout ?? 15000),
    fileRoot,
  })
  try {
    const navigation = url ? await page.goto(url) : await page.setContent(await stdin(), { url: values.base })
    if (values.time !== undefined) page.seek(Number(values.time))
    const report = (value: unknown) => console.log(JSON.stringify(value, null, 2))
    switch (command) {
      case "evaluate":
        report((await page.evaluate(values.expression!)) ?? null)
        break
      case "pdf": {
        const pdf = await page.pdf({
          format: values.format as PDFOptions["format"],
          media: values.media as PDFOptions["media"],
          margin: Number(values.margin ?? 0),
          background: values.background,
        })
        if (output === "-") process.stdout.write(pdf)
        else await writeFile(output, pdf)
        break
      }
      case "render": {
        const png = page.screenshot({
          scale: Number(values.scale ?? 1),
          fullPage: values["full-page"],
          background: values.background,
        })
        if (output === "-") process.stdout.write(png)
        else await writeFile(output, png)
        break
      }
      case "inspect": {
        const elements = page.queryAll(values.selector ?? "body").map((el) => ({
          tag: el.localName,
          id: el.id,
          box: page.boundingBox(el),
          text: page.text(el),
          ...(values.explain || values.property
            ? { inspection: page.inspect(el, { properties: values.property }) }
            : {}),
        }))
        report({
          ...navigation,
          title: page.title,
          viewport: page.viewport,
          documentSize: page.documentSize,
          elements,
          errors: page.errors,
          ...(enableScripts
            ? { scriptErrors: page.scriptErrors, consoleMessages: page.consoleMessages }
            : {}),
        })
        break
      }
      case "text":
        console.log(
          values.selector
            ? page
                .queryAll(values.selector)
                .map((el) => page.text(el))
                .join("\n")
            : page.text(),
        )
        break
      case "links":
        report(page.links())
        break
      case "html":
        console.log(page.content())
        break
    }
    if (command !== "inspect") {
      for (const error of [...page.errors, ...page.scriptErrors]) {
        console.error(`${cliName}: ${error.message} (${error.url.slice(0, 160)})`)
      }
    }
  } finally {
    page.close()
  }
}

main().catch((error) => {
  if (error instanceof Error && "code" in error && error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    error.message =
      error.message.split(". To specify a positional argument")[0] + `\nRun ${cliName} --help for usage.`
  }
  console.error(`${cliName}: ` + (error instanceof Error ? error.message : String(error)))
  process.exitCode = 1
})
