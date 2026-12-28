import { test } from "node:test"
import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { imageSize } from "image-size"
import { Browser, Page, render } from "browser-typescript"

const viewport = { width: 400, height: 200 }
function fresh(t, options = {}) {
  const page = new Page({ viewport, ...options })
  t.after(() => page.close())
  return page
}
const html = (text, headers = {}) =>
  new Response(text, { headers: { "Content-Type": "text/html; charset=utf-8", ...headers } })

test("a real HTTP visit shares cookies between tabs, follows a form redirect and restores state", async (t) => {
  const requests = []
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const data of req) body += data
    requests.push({ url: req.url, method: req.method, cookie: req.headers.cookie, body })
    res.setHeader("Content-Type", "text/html; charset=utf-8")
    if (req.url === "/start") {
      res.setHeader("Set-Cookie", "visit=1; HttpOnly; Path=/")
      res.end(
        '<title>Notes</title><form action="/save" method=post><input name=title required><textarea name=body></textarea><input type=checkbox value=yes name=star><select name=lang><option>en</option><option>de</option></select><input name=ignored disabled><button name=button value=save>Save</button></form>',
      )
    } else if (req.url === "/save") {
      res.writeHead(303, { Location: "/notes" })
      res.end()
    } else if (req.url === "/notes") res.end("<h1>Gespeichert ✓</h1>")
    else {
      res.statusCode = 404
      res.end("Missing")
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())
  const base = "http://127.0.0.1:" + server.address().port
  const browser = new Browser({ viewport })
  t.after(() => browser.close())
  const page = await browser.open(base + "/start")
  assert.equal(page.title, "Notes")
  assert.equal(page.document.cookie, "")
  assert.equal(await page.click("button"), null)
  assert.equal(requests.length, 1)
  page.fill("input", "Café & Tea")
  page.fill("textarea", "one\ntwo")
  await page.click("[name=star]")
  page.fill("select", "de")
  const result = await page.click("button")
  assert.equal(result.url, base + "/notes")
  assert.equal(page.text(), "Gespeichert ✓")
  assert.deepEqual(requests[1], {
    url: "/save",
    method: "POST",
    cookie: "visit=1",
    body: "title=Caf%C3%A9+%26+Tea&body=one%0D%0Atwo&star=yes&lang=de&button=save",
  })
  assert.equal(requests[2].method, "GET")
  assert.equal(page.back().url, base + "/start")
  assert.equal(page.query("textarea").value, "one\ntwo")
  assert.equal(page.query("select").value, "de")
  assert.equal(page.forward().url, base + "/notes")
  const second = await browser.open(base + "/missing")
  assert.equal(requests.at(-1).cookie, "visit=1")
  assert.equal(second.status, 404)
  assert.equal(second.text(), "Missing")
  assert.deepEqual(browser.pages, [page, second])
  second.close()
  assert.deepEqual(browser.pages, [page])
  browser.close()
  assert.ok(page.closed)
  assert.throws(() => browser.newPage(), /closed/)
  assert.throws(() => page.text(), /closed/)
})

test("the latest navigation wins, cancellation and failed loads leave the active document intact", async (t) => {
  let release
  const page = fresh(t, {
    fetch: async (url) => {
      if (url.pathname === "/broken") throw new Error("offline")
      if (url.pathname === "/slow")
        return new Promise((resolve) => {
          release = resolve
        })
      return html("<h1>Current</h1>")
    },
  })
  const old = page.goto("https://test.example/slow")
  const next = page.goto("https://test.example/fast")
  await assert.rejects(old, { name: "AbortError" })
  release(html("Old"))
  await next
  assert.equal(page.text(), "Current")
  await assert.rejects(page.goto("/broken"), /offline/)
  const controller = new AbortController()
  const pending = page.goto("/slow", { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: "AbortError" })
  const stopped = page.goto("/slow")
  page.stop()
  await assert.rejects(stopped, { name: "AbortError" })
  assert.deepEqual(page.history, ["https://test.example/fast"])
  assert.equal(page.text(), "Current")
  const closing = page.goto("/slow")
  page.close()
  await assert.rejects(closing, { name: "AbortError" })
})

test("relative links honor base, nested targets and preventDefault, and GET forms replace query strings", async (t) => {
  const page = fresh(t, { fetch: async () => html("Destination") })
  await page.setContent(
    '<base href="/posts/"><a href="first"><b>Read</b> more</a><form action="search?old#top"><input name=q value="a &amp; b"><input name=q value=c></form>',
    { url: "https://blog.example/" },
  )
  assert.deepEqual(page.links(), [{ href: "https://blog.example/posts/first", text: "Read more" }])
  page.query("a").addEventListener("click", (event) => event.preventDefault(), { once: true })
  assert.equal(await page.click("b"), null)
  assert.equal((await page.click("b")).url, "https://blog.example/posts/first")
  page.back()
  page.query("form").addEventListener("submit", (e) => e.preventDefault(), { once: true })
  assert.equal(await page.submit("form"), null)
  assert.equal((await page.submit("form")).url, "https://blog.example/posts/search?q=a+%26+b&q=c#top")
  assert.equal(page.canGoForward, false)
  assert.equal(page.back().url, "https://blog.example/")
  assert.equal(page.back(), null)
})

test("same-document visits keep the DOM and restore scroll offsets", async (t) => {
  const p = fresh(t)
  await p.setContent(
    '<style>body{margin:0} a{display:block;height:40px} section{height:300px}</style><a href="#caf%C3%A9">Jump</a><section>One</section><section id="café">Two</section>',
    { url: "https://x.example/" },
  )
  const doc = p.document
  const changed = []
  doc.defaultView.addEventListener("hashchange", (e) => changed.push(e.newURL))
  await p.clickAt(4, 6)
  assert.equal(p.document, doc)
  assert.equal(p.scrollPosition.y, 340)
  assert.equal(p.query("#café").getBoundingClientRect().top, 0)
  assert.equal(p.boundingBox("#café").y, 340)
  p.scrollTo(0, 390)
  p.back()
  assert.equal(p.scrollPosition.y, 0)
  assert.equal(p.document.URL, "https://x.example/")
  p.forward()
  assert.equal(p.scrollPosition.y, 390)
  assert.equal(changed.length, 3)
  assert.equal(p.hitTest(-1, 0), null)
  assert.equal(p.hitTest(10, 50).id, "café")
})

test("history limits, branching, replacement, reload and stale elements", async (t) => {
  let n = 0
  const p = fresh(t, { historyLimit: 2, fetch: async () => html("<p>" + ++n + "</p>") })
  await p.goto("https://x.example/a")
  const previous = p.query("p")
  await p.goto("/b")
  assert.throws(() => p.style(previous), /outside/)
  await p.goto("/c")
  assert.equal(p.history.length, 2)
  p.back()
  await p.reload()
  assert.equal(p.text(), "4")
  assert.equal(p.canGoForward, true)
  await p.goto("/d")
  assert.equal(p.forward(), null)
  assert.deepEqual(p.history, ["https://x.example/b", "https://x.example/d"])
  assert.throws(() => new Page({ historyLimit: 0 }), RangeError)
})

test("script elements and event attributes stay inert while host DOM listeners run", async (t) => {
  const page = fresh(t)
  await page.setContent(
    '<title>Original</title><script>document.title="Page script"</script><button onclick="document.title=\'Inline\'">Click</button><details><summary>Show</summary><p>Inside</p></details>',
  )
  assert.equal(page.title, "Original")
  let clicks = 0
  page.query("button").addEventListener("click", () => clicks++)
  await page.click("button")
  assert.equal(page.title, "Original")
  assert.equal(clicks, 1)
  assert.equal(page.boundingBox("details p"), null)
  await page.click("summary")
  assert.ok(page.boundingBox("details p"))
  assert.match(page.text(), /Inside/)
})

test("input and select events support cancellation, validation and label activation", async (t) => {
  const p = fresh(t)
  await p.setContent(
    "<input id=x><label for=y>Toggle</label><input type=checkbox id=y><input disabled id=z><input readonly id=r><select><option>A<option disabled>B</select>",
  )
  const field = p.query("#x")
  const events = []
  for (const name of ["beforeinput", "input", "change"])
    field.addEventListener(name, (e) => events.push(e.type))
  field.addEventListener("beforeinput", (e) => e.preventDefault(), { once: true })
  p.fill(field, "rejected")
  assert.equal(field.value, "")
  p.fill(field, "ok")
  assert.deepEqual(events, ["beforeinput", "beforeinput", "input", "change"])
  assert.throws(() => p.fill("#z", "x"), /disabled/)
  assert.throws(() => p.fill("#r", "x"), /read-only/)
  assert.throws(() => p.fill("select", "B"), /enabled option/)
  await p.click("label")
  assert.ok(p.query("#y").checked)
})

test("linked CSS, images, asset errors and explicit refresh follow DOM changes", async (t) => {
  const p = fresh(t, {
    fetch: async (url) =>
      url.pathname.endsWith(".css") ? new Response("main{width:125px}") : new Response("", { status: 404 }),
  })
  await p.setContent("<link rel=stylesheet href=style.css><main><img src=missing.png alt=map></main>", {
    url: "https://example.test/",
  })
  assert.equal(p.boundingBox("main").width, 125)
  assert.equal(p.errors.length, 1)
  const img = p.query("img")
  img.src =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><rect width="48" height="24" fill="navy"/></svg>',
    )
  await p.refreshAssets()
  assert.deepEqual(p.errors, [])
  assert.equal(img.naturalWidth, 48)
  assert.equal(img.naturalHeight, 24)
  assert.equal(p.boundingBox("img").height, 24)
  img.src = "new.svg"
  assert.equal(img.naturalWidth, 0)
})

test("one-shot render, image scaling, full page and input limits", async (t) => {
  const p = fresh(t)
  const source = "<style>body{margin:0}main{height:600px;background:navy}</style><main>Blue</main>"
  await p.setContent(source)
  const bytes = await render(source, { viewport, scale: 2, fullPage: true })
  assert.deepEqual(bytes, p.screenshot({ scale: 2, fullPage: true }))
  const { width, height } = imageSize(bytes)
  assert.deepEqual([width, height], [800, 1200])
  assert.throws(() => p.resize({ width: NaN, height: 20 }), RangeError)
  assert.throws(() => p.screenshot({ scale: 0 }), RangeError)
  assert.throws(() => p.scrollTo(Infinity, 0), RangeError)
  assert.deepEqual(p.viewport, viewport)
})

test("text and JSON documents are escaped and unsupported document types leave history unchanged", async (t) => {
  const p = fresh(t)
  await p.goto("data:text/plain;charset=utf-8,%3Cb%3EHello%3C/b%3E")
  assert.equal(p.query("b"), null)
  assert.equal(p.text(), "<b>Hello</b>")
  await p.goto("data:application/json,%7B%22n%22%3A42%7D")
  assert.equal(p.text(), '{"n":42}')
  await assert.rejects(p.goto("data:application/octet-stream,123"), /Unsupported/)
  assert.equal(p.history.length, 2)
})

test("stopping event propagation preserves default actions and the submitter can bypass validation", async (t) => {
  const p = fresh(t, { fetch: async () => html("Done") })
  await p.setContent(
    '<form action="/save"><input name=q required><button formnovalidate>Send</button></form><a href="/next">Next</a>',
    { url: "https://x.example/" },
  )
  p.query("form").addEventListener("submit", (e) => e.stopPropagation())
  assert.equal((await p.click("button")).url, "https://x.example/save?q=")
  p.back()
  assert.equal(p.query("form").noValidate, false)
  p.query("a").addEventListener("click", (e) => e.stopPropagation())
  assert.equal((await p.click("a")).url, "https://x.example/next")
})

test("select sizes reflect the longest option, and filling a multiple select replaces the selection", async (t) => {
  const p = fresh(t)
  await p.setContent(
    "<select multiple><option selected>A</option><option selected>Much longer text</option></select>",
  )
  const width = p.boundingBox("select").width
  assert.ok(width > 95)
  p.fill("select", "A")
  assert.equal(p.query("select").selectedOptions.length, 1)
  p.fill("select", "Much longer text")
  assert.equal(p.boundingBox("select").width, width)
})

test("reloading inline HTML restores its original markup without fetching the base URL", async (t) => {
  const p = fresh(t, {
    fetch: () => {
      throw new Error("Unexpected network request")
    },
  })
  await p.setContent("<main>Before</main>", { url: "https://example.test/story" })
  p.query("main").textContent = "After"
  assert.equal(p.text(), "After")
  await p.reload()
  assert.equal(p.text(), "Before")
  assert.deepEqual(p.history, ["https://example.test/story"])
})

test("computed DOM styles stay live through responsive layout and CSSOM rule insertion", async (t) => {
  const p = fresh(t)
  await p.setContent(
    "<style>body{margin:0}main{line-height:1.5;color:green}@media(max-width:450px){main{width:50%;color:red;background:#abc}}</style><main>Guide</main>",
  )
  const el = p.query("main")
  const style = p.document.defaultView.getComputedStyle(el)
  assert.equal(style.width, "200px")
  assert.equal(style.getPropertyValue("color"), "rgb(255, 0, 0)")
  assert.equal(style.backgroundColor, "rgb(170, 187, 204)")
  assert.equal(style.lineHeight, "24px")
  p.resize({ width: 600, height: 200 })
  assert.equal(style.width, "600px")
  assert.equal(style.color, "rgb(0, 128, 0)")
  const sheet = p.document.styleSheets[0]
  const index = sheet.insertRule("main{width:75%}", sheet.cssRules.length)
  assert.equal(style.width, "450px")
  sheet.deleteRule(index)
  assert.equal(style.width, "600px")
})
