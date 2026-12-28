import assert from "node:assert/strict"
import { test } from "node:test"
import { Browser, Page } from "browser-typescript"

const url = "https://guide.example/stops"
const open = async (page, href = url, source = "") => {
  await page.setContent("<!doctype html>" + source, { url: href })
  assert.deepEqual(page.scriptErrors, [])
  return page.document.defaultView
}
function browserFor(t, options = {}) {
  const browser = new Browser({ javaScript: true, ...options })
  t.after(() => browser.close())
  return browser
}

test("page code and host window share a live Storage interface, including named keys", async (t) => {
  const page = browserFor(t).newPage()
  const win = await open(
    page,
    url,
    `<script>
    localStorage.saved=JSON.stringify(["market","park"])
    sessionStorage.setItem(12,false)
  </script>`,
  )
  const storage = win.localStorage
  assert.equal(storage, win.localStorage)
  assert.ok(storage instanceof win.Storage)
  assert.equal(Object.prototype.toString.call(storage), "[object Storage]")
  assert.deepEqual(JSON.parse(storage.saved), ["market", "park"])
  assert.equal(win.sessionStorage[12], "false")
  storage.setItem("state", { toString: () => "open" })
  assert.deepEqual(
    await page.evaluate(`[
    localStorage===window.localStorage, sessionStorage instanceof Storage,
    localStorage.state, "state" in localStorage, Object.keys(localStorage).sort(),
    sessionStorage.key(0),sessionStorage.key(-1),sessionStorage.getItem("missing"),
    localStorage.missing===undefined,localStorage.length
  ]`),
    [true, true, "open", true, ["saved", "state"], "12", null, null, true, 2],
  )
  assert.deepEqual(
    await page.evaluate(`[
    delete localStorage.saved,localStorage.getItem("saved"), localStorage.key(0),
    localStorage.key(2**32),localStorage.length
  ]`),
    [true, null, "state", "state", 1],
  )
  assert.deepEqual({ ...storage }, { state: "open" })
  await page.evaluate(
    `localStorage.removeItem("state"); localStorage.setItem(null,undefined); localStorage.empty=""`,
  )
  assert.equal(storage.getItem("null"), "undefined")
  assert.equal(storage.empty, "")
  assert.equal("empty" in storage, true)
  storage.clear()
  assert.deepEqual(await page.evaluate("[localStorage.length,sessionStorage.length]"), [0, 1])
})

test("local data follows an HTTP origin across tabs, session data follows one tab", async (t) => {
  const browser = browserFor(t)
  const a = browser.newPage(),
    b = browser.newPage()
  await open(
    a,
    url,
    `<script>
   localStorage.visits=Number(localStorage.visits||0)+1
   sessionStorage.visits=Number(sessionStorage.visits||0)+1
 </script>`,
  )
  const other = await open(b, "https://GUIDE.example:443/another?q=two#stop")
  assert.equal(other.localStorage.visits, "1")
  assert.equal(other.sessionStorage.visits, undefined)
  other.sessionStorage.visits = 8
  await a.reload()
  assert.deepEqual(await a.evaluate("[localStorage.visits,sessionStorage.visits]"), ["2", "2"])
  assert.deepEqual(await b.evaluate("[localStorage.visits,sessionStorage.visits]"), ["2", "8"])
  for (const address of [
    "http://guide.example/stops",
    "https://guide.example:9000/",
    "https://other.guide.example/",
  ]) {
    const win = await open(a, address)
    assert.equal(win.localStorage.length, 0, address)
    assert.equal(win.sessionStorage.length, 0, address)
    win.localStorage.visits = 30
  }
  await open(a)
  assert.deepEqual(await a.evaluate("[localStorage.visits,sessionStorage.visits]"), ["2", "2"])
  const fresh = await open(browserFor(t).newPage())
  assert.deepEqual([fresh.localStorage.length, fresh.sessionStorage.length], [0, 0])
  a.close()
  b.close()
  const reopened = await open(browser.newPage())
  assert.deepEqual([reopened.localStorage.visits, reopened.sessionStorage.getItem("visits")], ["2", null])
})

test("history documents observe writes by newer documents and tab storage survives eviction", async (t) => {
  const page = browserFor(t).newPage()
  const first = await open(page, url, "<script>const held=sessionStorage;held.saved='pier'</script>")
  await page.goto("#pier")
  assert.equal(page.document.defaultView, first)
  await open(page, "https://other.example/")
  await page.evaluate('sessionStorage.saved="other"')
  await open(page, url + "?view=map")
  await page.evaluate('sessionStorage.saved="lake";localStorage.order="distance"')
  page.back()
  assert.equal(await page.evaluate("sessionStorage.saved"), "other")
  page.back()
  assert.equal(page.document.defaultView, first)
  assert.deepEqual(await page.evaluate("[held===sessionStorage,held.saved,localStorage.order]"), [
    true,
    "lake",
    "distance",
  ])
  await page.evaluate("held.clear()")
  page.forward()
  page.forward()
  assert.equal(await page.evaluate("sessionStorage.length"), 0)
  const limited = browserFor(t, { historyLimit: 1 }).newPage()
  const previous = await open(limited)
  const stale = previous.sessionStorage
  stale.selected = "park"
  await open(limited, "https://other.example/")
  assert.throws(() => stale.getItem("selected"), { name: "InvalidStateError" })
  const current = await open(limited)
  assert.equal(current.sessionStorage.selected, "park")
})

test("host storage works with scripts disabled and closed handles cannot alter surviving tabs", async (t) => {
  const browser = browserFor(t, { javaScript: false })
  const a = browser.newPage(),
    b = browser.newPage()
  const first = await open(a),
    second = await open(b)
  const held = first.localStorage
  held.route = "green"
  a.close()
  assert.throws(
    () => {
      held.route = "red"
    },
    { name: "InvalidStateError" },
  )
  assert.equal(second.localStorage.route, "green")
  const session = second.sessionStorage
  browser.close()
  assert.throws(() => session.clear(), { name: "InvalidStateError" })
  assert.throws(() => second.localStorage, { name: "InvalidStateError" })
  const standalone = new Page()
  t.after(() => standalone.close())
  const win = await open(standalone)
  assert.equal(win.localStorage.length, 0)
})

test("opaque and file origins reject access at the getter in both realms", async (t) => {
  const page = browserFor(t).newPage()
  const attempts = async () => {
    const win = page.document.defaultView
    for (const area of ["localStorage", "sessionStorage"]) {
      assert.throws(
        () => win[area],
        (e) => e instanceof win.DOMException && e.name === "SecurityError" && e.code === 18,
      )
      assert.deepEqual(
        await page.evaluate(`try{window.${area}}catch(e){[e.name,e.code,e instanceof DOMException]}`),
        ["SecurityError", 18, true],
      )
    }
  }
  await attempts()
  for (const href of ["file:///guide/index.html", "data:text/html,example", "about:blank"]) {
    await open(page, href)
    await attempts()
  }
  assert.deepEqual(page.scriptErrors, [])
})

test("quota includes keys and UTF-16 values, recovers on removal, and failed writes are atomic", async (t) => {
  const browser = browserFor(t),
    page = browser.newPage()
  const { localStorage: local, sessionStorage: session, DOMException } = await open(page)
  local.setItem("a", "a".repeat(4_999_996))
  local.setItem("b", "🌿")
  assert.throws(
    () => local.setItem("b", "🌿x"),
    (e) => e instanceof DOMException && e.name === "QuotaExceededError" && e.code === 22,
  )
  assert.deepEqual(
    await page.evaluate(
      `try {localStorage.extra="saved"} catch(e) {[e.name,e.code,e instanceof DOMException,localStorage.b,localStorage.length]}`,
    ),
    ["QuotaExceededError", 22, true, "🌿", 2],
  )
  const other = await open(browser.newPage())
  assert.equal(other.localStorage.getItem("extra"), null)
  session.b = "independent"
  assert.equal(session.b, "independent")
  local.removeItem("b")
  local.setItem("a", "a".repeat(4_999_999))
  assert.throws(() => other.localStorage.setItem("k", ""), { name: "QuotaExceededError" })
  other.localStorage.clear()
  assert.equal(local.length, 0)
  await page.evaluate('localStorage.a="short"')
  assert.equal(local.a, "short")
})

test("missing arguments, symbols and method name collisions preserve Web Storage behavior", async (t) => {
  const page = browserFor(t).newPage()
  const win = await open(page)
  const store = win.localStorage
  for (const name of ["key", "getItem", "setItem", "removeItem"]) {
    assert.throws(() => store[name](), TypeError)
    assert.equal(await page.evaluate(`try{localStorage.${name}()}catch(e){e instanceof TypeError}`), true)
  }
  assert.throws(() => store.setItem("missing"), TypeError)
  assert.throws(() => store.getItem(Symbol()), TypeError)
  assert.throws(() => new win.Storage(), TypeError)
  assert.throws(() => win.Storage.prototype.clear.call({}), TypeError)
  for (const key of ["length", "setItem", "__proto__", "constructor"]) store.setItem(key, "value")
  assert.equal(store.length, 4)
  assert.equal(typeof store.setItem, "function")
  assert.equal(Object.getPrototypeOf(store), win.Storage.prototype)
  assert.deepEqual(
    await page.evaluate(
      `["length","setItem","__proto__","constructor"].map(key=>sessionStorage.getItem(key)??localStorage.getItem(key))`,
    ),
    Array(4).fill("value"),
  )
})

test("oversized guest values fail before consuming the script message budget", async (t) => {
  const page = browserFor(t, { javaScript: { timeoutMs: 5000 } }).newPage()
  await open(page)
  assert.deepEqual(
    await page.evaluate(`
    localStorage.saved="pier"
    try { localStorage.saved="海".repeat(5_000_000) }
    catch (e) { [e.name,e.code,localStorage.saved] }
  `),
    ["QuotaExceededError", 22, "pier"],
  )
})
