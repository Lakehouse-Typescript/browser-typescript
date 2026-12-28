import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Browser, Page } from "browser-typescript"

const root = dirname(createRequire(import.meta.url).resolve("font-loading-typescript/package.json"))
const ahem = readFileSync(new URL("./wpt/fonts/Ahem.ttf", import.meta.url))
const mono = readFileSync(join(root, "examples/LiberationMono-Regular.woff2"))
const viewport = { width: 360, height: 100 }
const url = "https://fonts.example/doc/page.html"
const pageFor = (t, options = {}) => {
  const page = new Page({ viewport, fontLoading: true, ...options })
  t.after(() => page.close())
  return page
}
const markup = (rules, text = "iiii") =>
  `<!doctype html><style>${rules}body{margin:0}span{font:20px/20px Atlas,sans-serif;color:#b72136}</style><span>${text}</span>`
const face = (src = "/a.ttf", extra = "") => `@font-face{font-family:Atlas;src:url("${src}");${extra}}`
const width = (page) => page.boundingBox("span").width
const pdfTool = (file, pdf, ...args) =>
  execFileSync(file, [...args, "-"], { input: pdf, maxBuffer: 4 * 1024 * 1024 })
async function pixel(bytes) {
  const image = await loadImage(bytes)
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return [...ctx.getImageData(36, 10, 1, 1).data]
}

test("web fonts are opt-in and honor subresources none even for data URLs", async (t) => {
  for (const options of [{ fontLoading: false }, { subresources: "none" }]) {
    const page = pageFor(t, {
      ...options,
      fetch() {
        throw new Error("unexpected request")
      },
    })
    await page.setContent(markup(face("data:font/ttf;base64," + ahem.toString("base64")) + face()), { url })
    assert.deepEqual(page.errors, [])
    assert.ok(width(page) < 50)
    if (options.subresources === "none") assert.equal(page.document.fonts.size, 0)
  }
})

test("redirected and imported sheets resolve fonts locally, deduplicate requests and try sources in order", async (t) => {
  const paths = []
  const page = pageFor(t, {
    fetch: async (source) => {
      const path = new URL(source).pathname
      paths.push(path)
      if (path === "/old.css")
        return new Response(null, { status: 302, headers: { location: "/v3/base.css" } })
      if (path === "/v3/base.css") return new Response('@import "nested/fonts.css" screen;')
      if (path === "/v3/nested/fonts.css")
        return new Response(
          `@font-face{font-family:Atlas;src:local("Missing"),url(skip.svg) format("svg"),url(broken.ttf),url(../a.ttf) format("truetype")}${face("../a.ttf", "font-weight:700")}`,
        )
      if (path === "/v3/a.ttf") return new Response(ahem)
      return new Response("invalid")
    },
  })
  await page.setContent('<link rel="stylesheet" href="/old.css">' + markup(""), { url })
  assert.deepEqual(paths.sort(), [
    "/old.css",
    "/v3/a.ttf",
    "/v3/base.css",
    "/v3/nested/broken.ttf",
    "/v3/nested/fonts.css",
  ])
  assert.deepEqual(page.errors, [])
  assert.equal(width(page), 80)
  const fonts = page.document.fonts
  assert.equal(await fonts.ready, fonts)
  assert.equal(fonts.status, "loaded")
  assert.equal(fonts.size, 2)
  assert.equal(fonts.check("20px NotDeclared"), true)
  assert.deepEqual(await fonts.load("20px NotDeclared"), [])
  const [bold] = await fonts.load('bold 20px/1.5 "Atlas"')
  assert.equal(bold.weight, "700")
  assert.equal(bold, await bold.loaded)
  assert.equal(await bold.load(), bold)
  assert.equal(bold, [...fonts][1])
  assert.equal(fonts.has(bold), true)
  assert.deepEqual([...fonts.entries()][1], [bold, bold])
  assert.throws(() => fonts.check("Atlas"), { name: "SyntaxError" })
  await assert.rejects(fonts.load("bold Atlas"), { name: "SyntaxError" })
})

test("native and Skia screenshots paint measured outlines and PDF embeds searchable web text", async (t) => {
  const page = pageFor(t, { fetch: async () => new Response(ahem) })
  await page.setContent(markup(face()), { url })
  assert.equal(width(page), 80)
  for (const renderer of ["native", "skia-typescript"])
    assert.deepEqual(await pixel(page.screenshot({ renderer })), [183, 33, 54, 255])
  const pdf = await page.pdf()
  assert.match(pdfTool("pdffonts", pdf).toString(), /Ahem/)
  assert.match(execFileSync("pdftotext", ["-", "-"], { input: pdf }).toString(), /iiii/)
  assert.deepEqual(
    await pixel(pdfTool("pdftoppm", pdf, "-r", "96", "-png", "-singlefile")),
    [183, 33, 54, 255],
  )
})

test("WOFF2, style, weight and Unicode ranges choose independent font runs", async (t) => {
  const page = pageFor(t, {
    fetch: async (source) => new Response(new URL(source).pathname.endsWith("woff2") ? mono : ahem),
  })
  const normal = face("/a.ttf", "unicode-range:U+0041;") + face("/b.woff2", "unicode-range:U+0069;")
  await page.setContent(
    markup(normal + face("/a.ttf", "font-weight:700") + face("/b.woff2", "font-style:italic"), "AiAi"),
    { url },
  )
  assert.deepEqual(page.errors, [])
  assert.ok(Math.abs(width(page) - 64) < 0.1)
  const fonts = page.document.fonts
  assert.deepEqual((await fonts.load("20px Atlas", "Ai")).map((face) => face.unicodeRange).sort(), [
    "U+41",
    "U+69",
  ])
  assert.deepEqual(await fonts.load("20px Atlas", "x"), [])
  const info = pdfTool("pdffonts", await page.pdf()).toString()
  assert.match(info, /Ahem/)
  assert.match(info, /LiberationMono/)
  page.query("span").style.fontWeight = "700"
  assert.equal(width(page), 80)
  page.query("span").style.fontStyle = "italic"
  assert.ok(Math.abs(width(page) - 48) < 0.1)
})

test("font visibility follows screen resizes and print media", async (t) => {
  const page = pageFor(t, {
    fetch: async (source) => new Response(new URL(source).pathname === "/mono" ? mono : ahem),
  })
  await page.setContent(
    markup(`@media screen and (min-width:300px){${face()}}@media print{${face("/mono")}}`),
    { url },
  )
  assert.equal(width(page), 80)
  assert.equal(page.document.fonts.size, 1)
  assert.match(pdfTool("pdffonts", await page.pdf()).toString(), /LiberationMono/)
  assert.match(pdfTool("pdffonts", await page.pdf({ media: "screen" })).toString(), /Ahem/)
  page.resize({ width: 210, height: 100 })
  assert.ok(width(page) < 50)
  assert.equal(page.document.fonts.size, 0)
  page.resize(viewport)
  assert.equal(width(page), 80)
})

test("refresh, navigation and sibling pages keep CSS face identity document-scoped", async (t) => {
  const browser = new Browser({
    viewport,
    fontLoading: true,
    fetch: async (source) => new Response(new URL(source).pathname === "/a.ttf" ? ahem : mono),
  })
  t.after(() => browser.close())
  const first = browser.newPage(),
    second = browser.newPage()
  await Promise.all([
    first.setContent(markup(face()), { url }),
    second.setContent(markup(face("/mono")), { url }),
  ])
  const fonts = first.document.fonts,
    old = [...fonts][0]
  assert.equal(width(first), 80)
  assert.ok(width(second) < 50)
  assert.notEqual(second.document.fonts, fonts)
  first.query("style").textContent = first.query("style").textContent.replace("/a.ttf", "/mono")
  await first.refreshAssets()
  assert.equal(first.document.fonts, fonts)
  assert.ok(!fonts.has(old))
  assert.ok(width(first) < 50)
  await second.setContent(markup(face()), { url: url + "?2" })
  assert.equal(width(second), 80)
  second.back()
  assert.ok(width(second) < 50)
})

test("invalid, over-budget and cross-origin fonts remain observable through errors and font status", async (t) => {
  for (const [options, pattern] of [
    [{ fetch: async () => new Response("bad") }, /Invalid/],
    [{ fetch: async () => new Response(ahem), maxBytes: 10 }, /10 bytes/],
    [{ fetch: async () => new Response(ahem), maxAssetBytes: 10 }, /byte limit/],
    [
      {
        fetch: async () =>
          new Response(null, { status: 301, headers: { location: "https://outside.example/a.ttf" } }),
      },
      /Cross-origin/,
    ],
    [{ fetch: () => new Promise(() => {}), timeout: 20 }, /timed out/],
  ]) {
    const page = pageFor(t, options)
    await page.setContent(markup(face()), { url })
    assert.equal(page.errors.length, 1)
    assert.match(page.errors[0].message, pattern)
    const fonts = page.document.fonts
    assert.equal(fonts.check("20px Atlas"), false)
    assert.equal([...fonts][0].status, "error")
    await assert.rejects(fonts.load("20px Atlas"), { name: "NetworkError" })
    await assert.rejects([...fonts][0].loaded, { name: "NetworkError" })
    assert.ok(width(page) < 50)
  }
})

test("web fonts share the page request budget with imports, and canceled work preserves the active page", async (t) => {
  const page = pageFor(t, {
    maxAssets: 1,
    fetch: async (source) =>
      new URL(source).pathname === "/a.css" ? new Response(face()) : new Promise(() => {}),
  })
  await page.setContent('<link href="/a.css" rel="stylesheet">' + markup(""), { url })
  assert.match(page.errors[0].message, /exceeds 1 resources/)
  const previous = page.document
  const controller = new AbortController()
  const loading = page.setContent(markup(face()), { url, signal: controller.signal })
  setTimeout(() => controller.abort(), 25)
  await assert.rejects(loading, { name: "AbortError" })
  assert.equal(page.document, previous)
})

test("guest document.fonts exposes the same completed faces and identity without font buffers", async (t) => {
  const page = pageFor(t, { javaScript: true })
  await page.setContent(markup(face("data:font/ttf;base64," + ahem.toString("base64"))), { url })
  const result = await page.evaluate(
    `(async()=>{const set=await document.fonts.ready;const [face]=await set.load("20px Atlas");return [set===document.fonts,set.status,set.size,set.check("20px Atlas"),face===[...set][0],await face.loaded===face,face.family,face.status,typeof face.data]})()`,
  )
  assert.deepEqual(result, [true, "loaded", 1, true, true, true, "Atlas", "loaded", "undefined"])
})

test("local sources select bundled Liberation faces without consulting the operating system", async (t) => {
  const requests = []
  const page = pageFor(t, {
    fetch: async (source) => {
      requests.push(new URL(source).pathname)
      return new Response(ahem)
    },
  })
  await page.setContent(
    markup(`@font-face{font-family:Atlas;src:local("Liberation Mono"),url(/unused.ttf)}
    @font-face{font-family:Atlas;font-weight:700;src:local("Nonexistent System Font"),url(/fallback.ttf)}`),
    { url },
  )
  assert.deepEqual(requests, ["/fallback.ttf"])
  assert.deepEqual(page.errors, [])
  assert.ok(Math.abs(width(page) - 48) < 0.1)
  page.query("span").style.fontWeight = "bold"
  assert.equal(width(page), 80)
})
