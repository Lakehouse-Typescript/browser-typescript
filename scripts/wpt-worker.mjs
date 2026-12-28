// Only trusted WPT harness files run in this dedicated Node process.
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from "node:fs"
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { Script } from "node:vm"
import { JSDOM, VirtualConsole } from "jsdom"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "../dist/index.js"
import { registerFont } from "../dist/paint-text.js"
import { Resources } from "../dist/resources.js"
import { View } from "../dist/view.js"

const viewport = { width: 800, height: 600 }
const types = {
  ".html": "text/html",
  ".htm": "text/html",
  ".xht": "application/xhtml+xml",
  ".xhtml": "application/xhtml+xml",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
}
class Unsupported extends Error {}

function localFiles(root, origin) {
  function read(url) {
    if (url.origin !== origin || url.username || url.password)
      throw new Unsupported("External resource: " + url)
    const path = decodeURIComponent(url.pathname)
    if (/\.sub\.|\.py$/i.test(path)) throw new Unsupported("Requires wptserve: " + path)
    const file = realpathSync(resolve(root, "." + path))
    const name = relative(root, file)
    if (name === ".." || name.startsWith(".." + sep) || isAbsolute(name))
      throw new Error("Resource outside the WPT root: " + url.pathname)
    return readFileSync(file)
  }
  return {
    read,
    fetch: async (url) =>
      new Response(read(url), {
        headers: { "Content-Type": types[extname(url.pathname)] ?? "application/octet-stream" },
      }),
  }
}

function checkAssets(errors) {
  if (errors.length) throw new Error(errors.map((e) => e.url + " – " + e.message).join("\n"))
}

let ahemLoaded = false
function checkDocument(document, files) {
  if (document.querySelector("iframe,frame,object,embed")) throw new Unsupported("Nested browsing context")
  if (document.querySelector('meta[name="variant" i]')) throw new Unsupported("WPT variants")
  if (document.querySelector('script[type="module" i], script[async], script[defer]'))
    throw new Unsupported("Requires module, async or deferred script scheduling")
  if (
    [...document.querySelectorAll("*")].some((element) =>
      element.getAttributeNames().some((name) => name.startsWith("on") && name in element),
    )
  ) {
    throw new Unsupported("Inline event handlers")
  }
  if (ahemLoaded) return
  for (const link of document.querySelectorAll('link[rel~="stylesheet" i][href]')) {
    if (new URL(link.href).pathname !== "/fonts/ahem.css") continue
    try {
      registerFont("Ahem", files.read(new URL("/fonts/Ahem.ttf", link.href)))
      ahemLoaded = true
      break
    } catch (error) {
      if (error.code === "ENOENT") throw new Unsupported("Requires /fonts/Ahem.ttf in the WPT root")
      throw error
    }
  }
}

function subtest(t) {
  const status = ["PASS", "FAIL", "TIMEOUT", "NOTRUN", "PRECONDITION_FAILED"][t.status] ?? "ERROR"
  return { name: t.name, status, message: t.message || undefined, stack: t.stack || undefined }
}

function runHarness(dom, files) {
  const window = dom.window
  const scripts = [...window.document.scripts]
  const context = dom.getInternalVMContext()
  let finish
  const completed = new Promise((resolve) => {
    finish = resolve
  })
  let installed = false
  // All script reads are synchronous so testharness observes the real load event.
  for (const [index, element] of scripts.entries()) {
    const type = element.type.trim().toLowerCase()
    if (type && !/^(text|application)\/(java|ecma)script$/.test(type)) continue
    const src = element.hasAttribute("src") ? new URL(element.src) : null
    if (src && /\/(?:testdriver(?:-vendor)?|idlharness)\.js$/.test(src.pathname)) {
      throw new Unsupported("Requires " + src.pathname)
    }
    const code = src ? files.read(src).toString("utf8") : element.textContent
    const filename = src?.pathname || window.location.pathname + "#script-" + (index + 1)
    try {
      new Script(code, { filename }).runInContext(context)
    } catch (error) {
      if (!installed) throw error
      // Let the upstream harness distinguish an uncaught exception from a
      // failed assertion in a single-page test.
      window.dispatchEvent(
        new window.ErrorEvent("error", {
          error,
          filename,
          message: error?.message ?? String(error),
        }),
      )
    }
    if (src?.pathname === "/resources/testharness.js") {
      if (installed) throw new Error("Duplicate test harness")
      installed = true
      window.setup({ output: false })
      window.add_result_callback((t) => process.send({ partial: subtest(t) }))
      window.add_completion_callback((tests, status) => {
        const subtests = Array.from(tests, subtest)
        const harness = ["OK", "ERROR", "TIMEOUT", "PRECONDITION_FAILED"][status.status] ?? "ERROR"
        let outcome = harness === "OK" ? "PASS" : harness === "PRECONDITION_FAILED" ? "SKIP" : harness
        if (outcome === "PASS") {
          if (!subtests.length) outcome = "ERROR"
          else if (subtests.some((t) => t.status === "TIMEOUT")) outcome = "TIMEOUT"
          else if (subtests.some((t) => ["FAIL", "ERROR", "NOTRUN"].includes(t.status))) outcome = "FAIL"
          else if (subtests.some((t) => t.status === "PRECONDITION_FAILED")) outcome = "SKIP"
        }
        finish({
          kind: "testharness",
          status: outcome,
          harness,
          subtests,
          message: status.message || (!subtests.length ? "No subtests completed" : undefined),
        })
      })
    }
  }
  if (!installed) throw new Error("Missing testharness.js")
  return completed
}

async function harness(source, options, parsed, files) {
  const assets = await new Resources({ fetch: files.fetch }).assets(parsed)
  checkAssets(assets.errors)
  // Load linked assets up front, then attach them to a fresh document before its
  // load event. Scripts run only in this second document, in source order.
  const dom = new JSDOM(source, { ...options, runScripts: "outside-only", pretendToBeVisual: true })
  const window = dom.window
  for (const key of ["XMLHttpRequest", "WebSocket", "EventSource", "fetch", "Worker", "SharedWorker"]) {
    Object.defineProperty(window, key, { value: undefined, configurable: true })
  }
  const selector = "style,link,svg,img"
  const elements = window.document.querySelectorAll(selector)
  const targets = new Map(Array.from(parsed.querySelectorAll(selector), (node, i) => [node, elements[i]]))
  const remap = (map) => new Map(Array.from(map, ([key, value]) => [targets.get(key), value]))
  const view = new View(dom, viewport, {
    sheets: remap(assets.sheets),
    images: remap(assets.images),
    errors: [],
  })
  try {
    return await runHarness(dom, files)
  } finally {
    view.close()
  }
}

async function capture(url, files) {
  const page = new Page({ viewport, fetch: files.fetch, javaScript: true })
  try {
    await page.goto(url)
    const doc = page.document
    checkDocument(doc, files)
    if (doc.querySelector(".reftest-wait")) throw new Unsupported("Deferred reftest capture")
    if (doc.querySelector('meta[name="fuzzy" i]')) throw new Unsupported("Fuzzy comparison metadata")
    checkAssets([...page.errors, ...page.scriptErrors])
    const png = page.screenshot()
    const ctx = createCanvas(viewport.width, viewport.height).getContext("2d")
    ctx.drawImage(await loadImage(png), 0, 0)
    return { png, pixels: ctx.getImageData(0, 0, viewport.width, viewport.height).data }
  } finally {
    page.close()
  }
}

function difference(a, b) {
  let differentPixels = 0,
    maxDifference = 0
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    )
    if (delta) {
      differentPixels++
      maxDifference = Math.max(maxDifference, delta)
    }
  }
  return { differentPixels, maxDifference }
}

async function reftest(url, links, files, artifacts) {
  const test = await capture(url, files)
  const references = []
  for (const link of links) {
    const reference = new URL(link.href)
    if (reference.origin !== url.origin || reference.protocol !== url.protocol)
      throw new Unsupported("External reference: " + reference)
    if (!["text/html", "application/xhtml+xml"].includes(types[extname(reference.pathname)]))
      throw new Unsupported("Expected an HTML or XHTML reference")
    if (reference.href === url.href) throw new Error("Self-referential reftest")
    const ref = await capture(reference, files)
    const diff = difference(test.pixels, ref.pixels)
    const relation = link.rel.toLowerCase()
    const satisfied = (diff.differentPixels === 0) === (relation === "match")
    references.push({ path: reference.pathname, relation, satisfied, ...diff })
    if (artifacts && !satisfied) {
      mkdirSync(artifacts, { recursive: true })
      writeFileSync(join(artifacts, "test.png"), test.png)
      writeFileSync(join(artifacts, `reference-${references.length}.png`), ref.png)
    }
  }
  const matches = references.filter((r) => r.relation === "match")
  const mismatches = references.filter((r) => r.relation === "mismatch")
  const ok = (!matches.length || matches.some((r) => r.satisfied)) && mismatches.every((r) => r.satisfied)
  return { kind: "reftest", status: ok ? "PASS" : "FAIL", references }
}

async function run({ root, path, artifacts }) {
  const origin = path.includes(".https.") ? "https://web-platform.test:8443" : "http://web-platform.test:8000"
  const url = new URL(path, origin)
  const files = localFiles(root, origin)
  const contentType = types[extname(url.pathname)]
  if (!["text/html", "application/xhtml+xml"].includes(contentType))
    throw new Unsupported("Expected an HTML or XHTML test")
  if (/[-.](manual|visual|print|crash|h2|sub)\./i.test(url.pathname))
    throw new Unsupported("Special WPT test type")
  const source = files.read(url)
  const options = { url: url.href, contentType, virtualConsole: new VirtualConsole() }
  const scan = new JSDOM(source, options)
  try {
    const doc = scan.window.document
    checkDocument(doc, files)
    const links = Array.from(doc.querySelectorAll('link[rel="match" i][href],link[rel="mismatch" i][href]'))
    if (links.length) return await reftest(url, links, files, artifacts)
    if (
      !Array.from(doc.scripts).some((s) => s.src && new URL(s.src).pathname === "/resources/testharness.js")
    )
      throw new Unsupported("No testharness.js or reftest references")
    return await harness(source, options, doc, files)
  } finally {
    scan.window.close()
  }
}

process.on("message", async (job) => {
  let result
  try {
    result = await run(job)
  } catch (error) {
    result = {
      status: error instanceof Unsupported ? "SKIP" : "ERROR",
      message: error?.message ?? String(error),
      stack: error?.stack,
    }
  }
  process.send({ result }, () => process.exit(0))
})
