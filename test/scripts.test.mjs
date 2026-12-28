import { test } from "node:test"
import assert from "node:assert/strict"
import { Browser, Page, render } from "browser-typescript"

function fresh(t, options = {}) {
  const page = new Page({ javaScript: true, ...options })
  t.after(() => page.close())
  return page
}
const url = "https://example.test/app/"
const js = (source) => new Response(source, { headers: { "content-type": "text/javascript" } })

test("page code requires opt-in and inactive scripts consume no asset requests", async (t) => {
  let requests = 0
  const page = fresh(t, {
    javaScript: false,
    fetch: () => {
      requests++
      return js("throw 1")
    },
  })
  await page.setContent(
    '<script src="./script.js"></script><p onclick="this.remove()">Original</p><script>document.body.textContent="changed"</script>',
    { url },
  )
  await page.click("p")
  assert.equal(page.text(), "Original")
  assert.equal(requests, 0)
  assert.deepEqual(page.scriptErrors, [])
  await assert.rejects(page.evaluate("1+2"), /Enable javaScript/)
  for (const options of [{ timeoutMs: 0 }, { timeoutMs: Infinity }, { memoryLimitBytes: 100 }, "true"])
    assert.throws(() => new Page({ javaScript: options }), /timeoutMs|memoryLimitBytes|javaScript/)
})

test("evaluations have isolated globals and return independent JSON snapshots", async (t) => {
  const b = new Browser({ javaScript: true })
  t.after(() => b.close())
  const a = b.newPage(),
    other = b.newPage()
  assert.equal(await a.evaluate("document.readyState"), "complete")
  await a.setContent("<p>Page</p><script>const local={value:41}; console.log('ready',local.value)</script>")
  await other.setContent("<p>Other</p>")
  const snapshot = await a.evaluate("local")
  snapshot.value = 17
  assert.equal(await a.evaluate("local.value+1"), 42)
  assert.equal(await other.evaluate("typeof local"), "undefined")
  assert.deepEqual(
    await a.evaluate("[typeof process,typeof require,typeof Buffer,typeof fetch,typeof WebAssembly]"),
    Array(5).fill("undefined"),
  )
  assert.equal(await a.evaluate("window===globalThis && self===document.defaultView"), true)
  assert.equal(await a.evaluate("void 0"), undefined)
  assert.deepEqual(a.consoleMessages, [{ level: "log", message: "ready 41" }])
  assert.deepEqual(a.scriptErrors, [])
  await assert.rejects(a.evaluate("const x={};x.x=x;x"), /circular|cyclic/)
  await assert.rejects(a.evaluate("throw new TypeError('bad input')"), /bad input/)
  assert.equal(await a.evaluate("1+1"), 2)
})

test("scripts use a shared live DOM, including layout, styles, controls and redraws", async (t) => {
  const p = fresh(t, { viewport: { width: 360, height: 140 } })
  await p.setContent(
    '<style>body{margin:0}.wide{width:50%}</style><div id="target">Old</div><input value="Empty">',
  )
  const previous = p.screenshot()
  const data = await p.evaluate(
    'const el=document.getElementById("target"); el.classList.add("wide"); el.style.backgroundColor="red"; el.dataset.walkId="18"; el.textContent=""; const em=document.createElement("em");em.textContent="New";el.append(em, " guide");document.querySelector("input").value="Done"; [el===document.querySelector("#target"), el.getBoundingClientRect().width, getComputedStyle(el).width,el.dataset.walkId, el.getAttribute("data-walk-id"),el.children.item(0)===em,em.parentElement===el,el.contains(em)]',
  )
  assert.deepEqual(data, [true, 180, "180px", "18", "18", true, true, true])
  assert.equal(p.text("#target"), "New guide")
  assert.equal(p.text("input"), "Done")
  assert.equal(p.inspect("#target").layout.width.used, 180)
  assert.notDeepEqual(p.screenshot(), previous)
  p.query("em").textContent = "Host"
  p.resize({ width: 440, height: 160 })
  assert.deepEqual(
    await p.evaluate("[innerWidth,el.offsetWidth,em.innerText,matchMedia('(min-width:400px)').matches]"),
    [440, 220, "Host", true],
  )
  assert.equal(await p.evaluate("em.remove();el.innerText"), "guide")
})

test("scripts, deferred sources, load events and microtasks preserve order", async (t) => {
  const calls = []
  const page = fresh(t, {
    fetch: (u) => {
      calls.push(u.href)
      return js('order.push(document.currentScript.getAttribute("src"))')
    },
  })
  await page.setContent(
    '<body><script>const order=[document.readyState];document.addEventListener("DOMContentLoaded",()=>order.push(document.readyState)); addEventListener("load",()=>order.push(document.readyState)); Promise.resolve().then(()=>order.push("microtask"))</script><script defer src="late.js"></script><script src="first.js"></script><script type="application/json">bad!</script><script src="first.js"></script><script>order.push("inline")</script>',
    { url },
  )
  assert.deepEqual(calls.sort(), [url + "first.js", url + "late.js"])
  assert.deepEqual(await page.evaluate("order"), [
    "loading",
    "microtask",
    "first.js",
    "first.js",
    "inline",
    "late.js",
    "interactive",
    "complete",
  ])
  assert.equal(await page.evaluate("document.currentScript"), null)
  assert.deepEqual(page.scriptErrors, [])
  await page.refreshAssets()
  assert.equal(calls.length, 2)
})

test("page listeners receive native events, including cancellation, capture, once and nested dispatch", async (t) => {
  const page = fresh(t)
  await page.setContent(
    '<a href="#go" onclick="return false">Stay</a><button>Click</button><input><script>const events=[];const button=document.querySelector("button"); const push=()=>events.push("removed");button.addEventListener("click",push);button.removeEventListener("click",push);document.addEventListener("click",e=>events.push("capture "+e.target.tagName),true);button.addEventListener("click",function(e){events.push(this===e.currentTarget);button.dispatchEvent(new Event("custom"))},{once:true});button.addEventListener("custom",()=>events.push("nested"));document.querySelector("input").oninput=e=>events.push(e.target.value)</script>',
    { url },
  )
  assert.equal(await page.click("a"), null)
  assert.equal(page.url, url)
  await page.click("button")
  await page.evaluate("button.click()")
  page.fill("input", "Hello")
  assert.deepEqual(await page.evaluate("events"), [
    "capture A",
    "capture BUTTON",
    true,
    "nested",
    "capture BUTTON",
    "Hello",
  ])
  assert.deepEqual(page.scriptErrors, [])
})

test("promises, timers and animation callbacks publish values and release pending work on close", async (t) => {
  const page = fresh(t)
  await page.setContent("<p>Time</p>")
  assert.equal(await page.evaluate("Promise.resolve(21).then(n=>2*n)"), 42)
  assert.equal(await page.evaluate('new Promise(resolve=>setTimeout(resolve,1,"timer"))'), "timer")
  assert.equal(
    await page.evaluate("new Promise(resolve=>requestAnimationFrame(time=>resolve(time>=0)))"),
    true,
  )
  assert.equal(
    await page.evaluate(
      "new Promise(resolve=>{let n=0;const id=setInterval(()=>{if(++n===2){clearInterval(id);resolve(n)}},1)})",
    ),
    2,
  )
  await assert.rejects(page.evaluate('Promise.reject(new Error("rejected"))'), /rejected/)
  const waiting = page.evaluate("new Promise(()=>{})")
  await new Promise((resolve) => setImmediate(resolve))
  page.close()
  await assert.rejects(waiting, /closed/)
})

test("document globals follow history, fragment navigation and reload", async (t) => {
  const page = fresh(t)
  await page.setContent(
    '<p id=place>One</p><script>let state=1; addEventListener("hashchange",()=>state++)</script>',
    { url },
  )
  await page.goto("#place")
  assert.equal(await page.evaluate("state"), 2)
  await page.setContent("<p>Two</p>", { url: url + "two" })
  assert.equal(await page.evaluate("typeof state"), "undefined")
  page.back()
  assert.equal(await page.evaluate("state"), 2)
  page.back()
  assert.equal(await page.evaluate("state"), 3)
  await page.reload()
  assert.equal(await page.evaluate("state"), 1)
})

test("external scripts respect asset policy, redirects, cancellation and combined byte budgets", async (t) => {
  const requests = []
  const page = fresh(t, {
    fetch: (u) => {
      requests.push(u.href)
      if (u.pathname.endsWith("redirect.js"))
        return new Response(null, { status: 302, headers: { location: "https://other.test/script.js" } })
      return js("globalThis.external=1")
    },
  })
  await page.setContent(
    '<script src="redirect.js"></script><script src="https://other.test/direct.js"></script>',
    { url },
  )
  assert.deepEqual(requests, [url + "redirect.js"])
  assert.equal(page.errors.length, 2)
  assert.ok(page.errors.every((e) => e.message.includes("Cross-origin")))
  assert.equal(await page.evaluate("typeof external"), "undefined")
  const blocked = fresh(t, { subresources: "none", fetch: () => assert.fail("No linked requests expected") })
  await blocked.setContent('<script src="deny.js"></script><script>globalThis.inline=2</script>', { url })
  assert.equal(await blocked.evaluate("inline"), 2)
  const limited = fresh(t, { maxAssetBytes: 10, fetch: () => js("globalThis.oversized=true") })
  await limited.setContent('<script src="big.js"></script>', { url })
  assert.match(limited.errors[0].message, /byte limit/)
  const slow = fresh(t, { fetch: () => new Promise(() => {}) })
  await slow.setContent("<p>Initial</p>")
  const pending = slow.setContent('<script src="wait.js"></script>', { url })
  slow.stop()
  await assert.rejects(pending, { name: "AbortError" })
  assert.equal(slow.text(), "Initial")
})

test("heap, CPU and pending promise limits produce diagnostics and allow further execution", async (t) => {
  const p = fresh(t, { javaScript: { timeoutMs: 150, memoryLimitBytes: 4 * 1024 * 1024 } })
  await p.setContent(
    '<p>Ready</p><script>throw new Error("test error")</script><script>while(true){}</script><script>document.title="Recovered"</script>',
  )
  assert.equal(p.title, "Recovered")
  assert.equal(p.scriptErrors.length, 2)
  assert.match(p.scriptErrors[0].message, /test error/)
  assert.match(p.scriptErrors[1].message, /timed out/)
  await assert.rejects(p.evaluate("new ArrayBuffer(16*1024*1024).byteLength"), /memory/i)
  await assert.rejects(p.evaluate("while(true){}"), /timed out/)
  await assert.rejects(p.evaluate("new Promise(()=>{})"), /promise timed out/)
  assert.equal(await p.evaluate("20+22"), 42)
})

test("the one-shot renderer includes isolated edits only when enabled", async () => {
  const viewport = { width: 70, height: 40 }
  const script = '<body><script>document.body.style.backgroundColor="red"</script>'
  assert.deepEqual(
    await render(script, { viewport, javaScript: true }),
    await render('<body style="background-color:red">', { viewport }),
  )
  assert.notDeepEqual(
    await render(script, { viewport }),
    await render(script, { viewport, javaScript: true }),
  )
})

test("queued work survives script exceptions and failed result conversion releases handles", async (t) => {
  const page = fresh(t)
  await page.setContent(`<script>
    const steps=[]
    Promise.resolve().then(()=>steps.push("first checkpoint"))
    throw new Error("startup")
  </script><script>steps.push("second script")</script>`)
  assert.deepEqual(await page.evaluate("steps"), ["first checkpoint", "second script"])
  assert.match(page.scriptErrors[0].message, /startup/)
  await assert.rejects(page.evaluate("Promise.resolve(()=>1)"), /JSON-compatible/)
  await assert.rejects(
    page.evaluate("const loop={}; loop.self=loop; Promise.resolve(loop)"),
    /circular|cyclic/,
  )
  await assert.rejects(
    page.evaluate("Promise.resolve({toJSON(){throw new Error('conversion failed')}})"),
    /conversion failed/,
  )
  assert.equal(await page.evaluate("Promise.resolve(42)"), 42)
  page.close()
})

test("a detached document root paints a blank viewport until restored", async (t) => {
  const viewport = { width: 140, height: 48 }
  const page = fresh(t, { viewport })
  await page.setContent("<p>Travel</p>")
  const original = page.screenshot()
  await page.evaluate("const root=document.documentElement; root.remove()")
  assert.equal(page.text(), "")
  assert.equal(page.hitTest(0, 0), null)
  assert.deepEqual(page.find("Travel"), [])
  assert.deepEqual(page.documentSize, viewport)
  assert.deepEqual(page.screenshot(), await render("", { viewport }))
  await page.evaluate("document.appendChild(root); void 0")
  assert.equal(page.text(), "Travel")
  assert.deepEqual(page.screenshot(), original)
})

test("a synchronous host listener can close a page during evaluation", async (t) => {
  const page = fresh(t)
  await page.setContent("<button>Close</button>")
  page.query("button").addEventListener("click", () => page.close())
  await assert.rejects(
    page.evaluate('document.querySelector("button").click()'),
    /closed|timed out|interrupted/,
  )
  assert.equal(page.closed, true)
})

test("inline handlers work on the initial blank document", async (t) => {
  const page = fresh(t)
  assert.equal(
    await page.evaluate(
      `document.body.innerHTML='<button onclick="document.title=this.textContent">Hi</button>'; document.querySelector("button").click(); document.title`,
    ),
    "Hi",
  )
})

test("linked script diagnostics preserve the response URL and guest stack", async (t) => {
  const page = fresh(t, {
    fetch: (u) =>
      u.pathname.endsWith("original.js")
        ? new Response(null, { status: 302, headers: { location: "bundle.js" } })
        : js("function boot(){ throw new Error('startup failed') } boot()"),
  })
  await page.setContent('<script src="original.js"></script>', { url })
  const [error] = page.scriptErrors
  assert.equal(error.url, url + "bundle.js")
  assert.match(error.message, /startup failed/)
  assert.match(error.stack, /boot.*bundle\.js/)
  assert.doesNotMatch(error.stack, /node_modules/)
})

test("elementsFromPoint returns fresh arrays of existing guest nodes and skips boxless text owners", async (t) => {
  const page = fresh(t)
  await page.setContent(`<!doctype html><style>body{margin:0;font:16px/20px Arial}
    main{height:40px}span{display:contents}</style><main><span>Lake trail</span></main>`)
  const result = await page.evaluate(`(() => {
    const hits = document.elementsFromPoint("4", 8)
    const tags = hits.map(el => el.localName)
    const same = hits[0] === document.querySelector('main')
    hits.length = 0
    const again = document.elementsFromPoint(4, 8).length
    document.querySelector("main").style.pointerEvents = "none"
    const top = document.elementsFromPoint(4, 8)[0].localName
    const invalid = [[NaN, 0], [0, Infinity], [0]].every(args => {
      try { document.elementsFromPoint(...args) } catch (e) { return e instanceof TypeError }
      return false
    })
    return [Array.isArray(hits), typeof hits.item, tags, same, again, top, invalid]
  })()`)
  assert.deepEqual(result, [true, "undefined", ["main", "body", "html"], true, 3, "body", true])
})

test("page scripts can read live client dimensions and border insets", async (t) => {
  const page = fresh(t)
  await page.setContent(`<!doctype html><style>
    main{width:100px;height:30px;padding:4px 8px;border:solid;border-width:2px 3px 4px 5px}
  </style><main></main>`)
  assert.deepEqual(
    await page.evaluate(`(() => {
    const el = document.querySelector("main")
    const before = [el.clientWidth, el.clientHeight, el.clientLeft, el.clientTop]
    el.style.width = "84px"
    return [...before, el.clientWidth, document.documentElement.clientWidth]
  })()`),
    [116, 38, 5, 2, 100, 1280],
  )
})
