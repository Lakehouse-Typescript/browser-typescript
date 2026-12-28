import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { once } from "node:events"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { createCanvas } from "@napi-rs/canvas"
import { JSDOM } from "jsdom"
import { Resources } from "../dist/resources.js"

const decode = (resource) => new TextDecoder().decode(resource.bytes)
const doc = (html, url = "https://fixture.example/") => new JSDOM(html, { url }).window.document

async function listen(t, handle) {
  const server = createServer(handle)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return new URL(`http://127.0.0.1:${server.address().port}/`)
}

test("relative redirect locations retain fragments and HTTP cookies, including multiple Set-Cookie values", async (t) => {
  const base = await listen(t, (request, response) => {
    if (request.url === "/forms/start") {
      response.writeHead(303, {
        location: "../finish",
        "set-cookie": ["colour=cyan; Path=/", "draft=1; HttpOnly; Path=/"],
      })
      response.end("Redirecting")
    } else {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end([request.method, request.url, request.headers.cookie].join(" "))
    }
  })
  const resources = new Resources()
  const result = await resources.load(new URL("forms/start#heading", base), {
    method: "POST",
    body: new URLSearchParams([["name", "test"]]),
  })
  assert.equal(result.url, new URL("finish#heading", base).href)
  assert.equal(result.status, 200)
  assert.equal(result.contentType, "text/html; charset=utf-8")
  assert.equal(decode(result), "GET /finish colour=cyan; draft=1")
  const dom = new JSDOM("", { url: result.url, cookieJar: resources.jar })
  assert.equal(dom.window.document.cookie, "colour=cyan")
  dom.window.document.cookie = "view=day"
  assert.equal(decode(await resources.load(base)), "GET / colour=cyan; draft=1; view=day")
  assert.equal(decode(await new Resources().load(base)), "GET / ")
})

test("307 resends the form and 404 returns a displayable response", async (t) => {
  const base = await listen(t, async (request, response) => {
    if (request.url === "/") {
      response.writeHead(307, { location: "submit" })
      response.end()
      return
    }
    let body = ""
    for await (const chunk of request) body += chunk
    response.writeHead(404)
    response.end(`${request.method} ${request.headers["content-type"]} ${body}`)
  })
  const result = await new Resources().load(base, {
    method: "POST",
    body: new URLSearchParams("q=two+words&emoji=%F0%9F%8C%8D"),
  })
  assert.equal(result.status, 404)
  assert.equal(
    decode(result),
    "POST application/x-www-form-urlencoded;charset=UTF-8 q=two+words&emoji=%F0%9F%8C%8D",
  )
})

test("HTTP requests respect redirect, byte and time budgets for the whole operation", async (t) => {
  const base = await listen(t, (request, response) => {
    switch (request.url) {
      case "/loop":
        response.writeHead(302, { location: "/loop" }).end()
        break
      case "/file":
        response.writeHead(302, { location: "file:///unreachable.html" }).end()
        break
      case "/large":
        response.writeHead(200, { "content-length": "1000" })
        response.flushHeaders()
        break
      case "/stream":
        response.write("1234")
        response.end("56789")
        break
      case "/slow":
        response.write("abc")
        break
      default:
        response.end("abcdefgh")
    }
  })
  const resources = new Resources({ maxBytes: 8, fileRoot: tmpdir() })
  const request = (path) => resources.load(new URL(path, base))
  assert.equal(decode(await request("/")), "abcdefgh")
  await assert.rejects(request("/stream"), /8 bytes/)
  await assert.rejects(request("/large"), /8 bytes/)
  await assert.rejects(request("/loop"), /redirects/)
  await assert.rejects(request("/file"), /protocol/)
  await assert.rejects(new Resources({ timeout: 100 }).load(new URL("slow", base)), { name: "TimeoutError" })
})

test("a stalled transport and a stalled body can be interrupted independently", async () => {
  const url = new URL("https://fixture.example/")
  const abort = new AbortController()
  const stalled = new Resources({ fetch: () => new Promise(() => {}), timeout: 40 })
  const operation = stalled.load(url, { signal: abort.signal })
  abort.abort(new Error("New navigation"))
  await assert.rejects(operation, /New navigation/)
  await assert.rejects(stalled.load(url), { name: "TimeoutError" })
  await assert.rejects(stalled.assets(doc('<img src="/asset.png">'), abort.signal), /New navigation/)
  const mid = new AbortController()
  let cancelled = false
  const slow = new Resources({
    fetch: async () =>
      new Response(
        new ReadableStream({
          pull() {
            queueMicrotask(() => mid.abort())
          },
          cancel() {
            cancelled = true
          },
        }),
      ),
  })
  await assert.rejects(slow.load(url, { signal: mid.signal }), { name: "AbortError" })
  assert.equal(cancelled, true)
})

test("file URLs require a root and all resolved local files stay under it", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "browser-files-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, "site")
  await mkdir(root)
  await writeFile(join(root, "a file.html"), '<link href="a.css?v=1" rel="stylesheet">')
  await writeFile(join(root, "a.css"), "body { margin: 0 }")
  await writeFile(join(dir, "other.html"), "another document")
  await symlink("../other.html", join(root, "other.html"))
  const url = pathToFileURL(join(root, "a file.html"))
  url.search = "?q=hello"
  const files = new Resources({ fileRoot: root })
  const page = await files.load(url)
  assert.equal(page.url, url.href)
  assert.equal(page.contentType, "text/html; charset=utf-8")
  const document = doc(decode(page), url.href)
  const assets = await files.assets(document)
  assert.deepEqual(assets.errors, [])
  assert.equal(assets.sheets.get(document.querySelector("link")), "body { margin: 0 }")
  await assert.rejects(new Resources().load(url), /fileRoot/)
  await assert.rejects(files.load(url, { referrer: "https://fixture.example/" }), /local page/)
  await assert.rejects(files.load(new URL(".", url)), /regular file/)
  await assert.rejects(files.load(new URL("../other.html", url)), /outside/)
  await assert.rejects(files.load(new URL("other.html", url)), /outside/)
  await assert.rejects(new Resources({ fileRoot: root, maxBytes: 1 }).load(url), /1 bytes/)
  const remote = doc(`<base href="${url}"><link rel="stylesheet" href="a.css">`)
  const blocked = await new Resources({ fileRoot: root, subresources: "all" }).assets(remote)
  assert.equal(blocked.sheets.size, 0)
  assert.match(blocked.errors[0].message, /local page/)
})

test("data documents preserve bytes and media types", async () => {
  const resources = new Resources({ maxBytes: 8 })
  const data = await resources.load(new URL("data:text/html;charset=utf-8,%F0%9F%8C%8D#top"))
  assert.equal(decode(data), "🌍")
  assert.equal(data.contentType, "text/html;charset=utf-8")
  assert.equal(decode(await resources.load(new URL("data:;base64,aGVsbG8="))), "hello")
  await assert.rejects(resources.load(new URL("data:,123456789")), /8 bytes/)
  await assert.rejects(resources.load(new URL("mailto:person@example.com")), /Unsupported protocol/)
})

test("asset policy covers redirected URLs and honors base URL, deduplication and opt-outs", async () => {
  const requests = []
  const transport = async (url) => {
    requests.push(url.href)
    if (url.pathname.endsWith("bounce")) return Response.redirect("https://cdn.example/redirect.css")
    if (url.pathname.endsWith("missing")) return new Response("Missing", { status: 404 })
    if (url.pathname.endsWith("photo")) return new Response(createCanvas(12, 20).toBuffer("image/png"))
    return new Response("strong {color: teal}", { headers: { "content-type": "text/css" } })
  }
  const document = doc(`
    <base href="/a/b/">
    <link rel="StyleSheet" href="../shared.css"><link rel="stylesheet" href="/a/shared.css">
    <link rel="stylesheet" href="https://cdn.example/article.css">
    <link rel="stylesheet" href="bounce"><link rel="stylesheet" disabled href="unused">
    <link rel="alternate stylesheet" href="other"><link rel="icon" href="icon">
    <img src="photo"><img src="photo"><img src="missing"><img src="">
  `)
  const result = await new Resources({ fetch: transport }).assets(document)
  assert.equal(requests.length, 4)
  assert.ok(requests.every((url) => url.startsWith("https://fixture.example/a/")))
  assert.equal(result.sheets.size, 2)
  assert.equal(result.sheets.get(document.querySelector("link")), "strong {color: teal}")
  assert.equal(result.images.size, 2)
  assert.equal(result.images.get(document.images[0]), result.images.get(document.images[1]))
  assert.equal(result.images.get(document.images[0]).height, 20)
  assert.deepEqual(result.errors.map((e) => e.message).sort(), [
    "Cross-origin resource blocked",
    "Cross-origin resource blocked",
    "HTTP 404",
  ])
  requests.length = 0
  const disabled = await new Resources({ fetch: transport, subresources: "none" }).assets(document)
  assert.deepEqual(disabled, { sheets: new Map(), images: new Map(), errors: [] })
  assert.equal(requests.length, 0)
  const all = await new Resources({ fetch: transport, subresources: "all" }).assets(document)
  assert.equal(all.sheets.size, 4)
  assert.ok(requests.includes("https://cdn.example/redirect.css"))
})

test("embedded SVG and PNG render while malformed, truncated and excessive images are reported", async () => {
  const png = createCanvas(17, 9).toBuffer("image/png")
  const document = doc(`
    <svg width="6" height="8"><rect fill="lime" width="6" height="8"/></svg>
    <img src="data:image/png;base64,${png.toString("base64")}">
    <img src="data:image/png;base64,${png.subarray(0, 25).toString("base64")}">
    <img src="data:image/png,invalid">
    <svg width="65535" height="65535"></svg>
    <link rel="stylesheet" href="data:text/css,body%7Bmargin:0%7D">
  `)
  const result = await new Resources().assets(document)
  assert.equal(result.images.get(document.querySelector("svg")).height, 8)
  assert.equal(result.images.get(document.images[0]).width, 17)
  assert.equal(result.images.size, 2)
  assert.equal(result.errors.length, 3)
  assert.ok(result.errors.some((error) => error.message.includes("pixel limit")))
  assert.equal(result.sheets.get(document.querySelector("link")), "body{margin:0}")
})

test("asset budgets cap unique requests, aggregate bytes and parallel tasks", async () => {
  const document = doc(Array.from({ length: 50 }, (_, i) => `<link rel="stylesheet" href="/${i}">`).join(""))
  let calls = 0
  let active = 0
  let peak = 0
  const resources = new Resources({
    maxAssets: 12,
    maxAssetBytes: 20,
    fetch: async () => {
      calls++
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setImmediate(resolve))
      active--
      return new Response("p{}")
    },
  })
  const result = await resources.assets(document)
  assert.ok(calls <= 12)
  assert.equal(peak, 6)
  assert.equal(result.sheets.size, 6)
  assert.ok(result.errors.some(({ message }) => message.includes("12 resources")))
  assert.ok(result.errors.some(({ message }) => message.includes("byte limit")))
})

test("reject invalid resource options at construction", () => {
  for (const options of [
    { timeout: -1 },
    { timeout: 0 },
    { maxBytes: Infinity },
    { maxBytes: 0.5 },
    { maxAssetBytes: 0 },
    { maxAssets: NaN },
    { fileRoot: "" },
    { subresources: "invalid" },
  ])
    assert.throws(() => new Resources(options))
})

test("imported CSS retains media, cascade order, final response URL and shared downloads", async () => {
  const document = doc(`
    <base href="/styles/">
    <style>@import "./shared.css" (width < 600px); .inline {display:block}</style>
    <link rel="stylesheet" href="main.css">
  `)
  const requests = []
  const result = await new Resources({
    fetch: async (url) => {
      requests.push(url.pathname)
      switch (url.pathname) {
        case "/styles/main.css":
          return Response.redirect("https://fixture.example/nested/site.css")
        case "/nested/site.css":
          return new Response(`@charset "utf-8"; @import url(./palette.css) screen; .main { color: red; }`)
        case "/nested/palette.css":
          return new Response(`@import url("../styles/shared.css") layer(base); .palette { color: blue; }`)
        case "/styles/shared.css":
          return new Response(".shared { font-size: 12px; }")
        default:
          throw new Error("Unexpected request " + url)
      }
    },
  }).assets(document)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(requests.sort(), [
    "/nested/palette.css",
    "/nested/site.css",
    "/styles/main.css",
    "/styles/shared.css",
  ])
  assert.match(
    result.sheets.get(document.querySelector("style")),
    /^@media \(width < 600px\)\{\.shared.*\.inline/s,
  )
  assert.match(
    result.sheets.get(document.querySelector("link")),
    /@media screen\{@layer base\{\.shared .*\.palette .*\.main /s,
  )
})

test("failed, cyclic and excessive imports leave following rules available", async () => {
  const document = doc(
    `<style>@import "a.css";@import "https://cdn.example/other.css";p { color: green } @import "late.css";</style>`,
  )
  const requests = []
  const fetch = async (url) => {
    requests.push(url.pathname)
    switch (url.pathname) {
      case "/a.css":
        return new Response('@import "b.css"; a { color: blue }')
      case "/b.css":
        return new Response('@import "a.css"; b { color: navy }')
      default:
        throw new Error("Unexpected request " + url)
    }
  }
  const result = await new Resources({ fetch }).assets(document)
  assert.deepEqual(requests, ["/a.css", "/b.css"])
  assert.deepEqual(
    result.errors.map((e) => e.message),
    ["Cyclic stylesheet import", "Cross-origin resource blocked"],
  )
  assert.match(
    result.sheets.get(document.querySelector("style")),
    /b \{ color: navy \}.*a \{ color: blue \}.*p \{ color: green \}/s,
  )
  requests.length = 0
  const limited = await new Resources({ fetch, maxAssets: 1 }).assets(document)
  assert.deepEqual(requests, ["/a.css"])
  assert.match(limited.errors[0].message, /1 resources/)
  const path = doc('<style>@import "/0";</style>')
  const deep = await new Resources({
    fetch: async (url) => new Response(`@import "/${Number(url.pathname.slice(1)) + 1}"; .level{}`),
  }).assets(path)
  assert.match(deep.errors[0].message, /depth exceeds 8/)
  assert.equal(deep.sheets.get(path.querySelector("style")).match(/\.level/g).length, 8)
})

test("SVG dimensions follow the viewBox ratio and keep external content outside the decoder", async () => {
  const svg =
    '<svg viewBox="0 0 3 1" xmlns="http://www.w3.org/2000/svg"><rect width="3" height="1" fill="red"/></svg>'
  const document = doc(`
    <svg viewBox="0 0 2 1" width="28"><image href="https://cdn.example/img.png" width="30" height="30"/>
     <path d="M0 0 H2 V1 H0Z" fill="green"/></svg>
    <img src="data:image/svg+xml,${encodeURIComponent(svg)}">
  `)
  const result = await new Resources({
    fetch: async () => assert.fail("Expected no network requests"),
  }).assets(document)
  assert.deepEqual(result.errors, [])
  assert.equal(result.images.get(document.querySelector("svg")).height, 14)
  assert.equal(result.images.get(document.querySelector("img")).height, 100)
  assert.equal(document.querySelector("image").getAttribute("href"), "https://cdn.example/img.png")
})

test("viewport changes re-evaluate imported media conditions without another network request", async () => {
  const { computeStyles } = await import("../dist/style.js")
  const document = doc('<style>@import "/tablet.css" screen and (min-width: 500px);</style><p>Hello</p>')
  let calls = 0
  const { sheets } = await new Resources({
    fetch: async () => {
      calls++
      return new Response("p { color: red }")
    },
  }).assets(document)
  const color = (width) =>
    computeStyles(document, { width, height: 800 }, sheets).get(document.querySelector("p")).color
  assert.equal(color(499), "black")
  assert.equal(color(500), "red")
  assert.equal(color(400), "black")
  assert.equal(calls, 1)
})

test("a shared asset budget cancels a streaming body as soon as the next chunk would exceed it", async () => {
  const document = doc('<link rel="stylesheet" href="sheet.css">')
  let cancelled = false
  const { errors, sheets } = await new Resources({
    maxAssetBytes: 12,
    fetch: async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array(8))
          },
          cancel() {
            cancelled = true
          },
        }),
      ),
  }).assets(document)
  assert.equal(cancelled, true)
  assert.equal(sheets.size, 0)
  assert.match(errors[0].message, /asset byte limit/)
})
