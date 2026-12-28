import assert from "node:assert/strict"
import { test } from "node:test"
import { Page } from "browser-typescript"

const url = "https://example.test/forms/"
async function fixture(t, html, options = {}) {
  const page = new Page({ javaScript: true, ...options })
  t.after(() => page.close())
  await page.setContent(html, { url })
  return page
}

test("cancellation and propagation survive handler errors and reach native default actions", async (t) => {
  const page = await fixture(
    t,
    `
    <a href="#away">Stay</a>
    <input type="checkbox">
    <script>
      const seen=[]
      const link=document.querySelector("a")
      link.addEventListener("click",event=>{
        event.preventDefault()
        throw new Error("link failed")
      })
      link.addEventListener("click",event=>seen.push(event.defaultPrevented))
      document.addEventListener("click",event=>seen.push(event.target.tagName))
      document.querySelector("input").onclick=event=>{
        event.preventDefault()
        event.stopImmediatePropagation()
        throw new Error("check failed")
      }
    </script>`,
  )
  assert.equal(await page.click("a"), null)
  assert.equal(page.url, url)
  await page.click("input")
  assert.equal(page.query("input").checked, false)
  assert.deepEqual(await page.evaluate("seen"), [true, "A"])
  assert.deepEqual(
    page.scriptErrors.map((e) => e.message),
    ["Error: link failed", "Error: check failed"],
  )
})

test("input, submit, mouse and fragment events include their native fields", async (t) => {
  const page = await fixture(
    t,
    `
    <form action="#saved">
      <input name="text" value="initial">
      <button id="save">Submit</button>
    </form>
    <script>
      const log=[]
      const input=document.querySelector("input")
      const save=document.getElementById("save")
      input.onbeforeinput=e=>{
        log.push([e instanceof InputEvent,e.inputType,e.data])
        if(e.data==="ignore")e.preventDefault()
      }
      save.onclick=e=>log.push([e instanceof MouseEvent,e.button,e.detail,e.clientX>0])
      document.querySelector("form").onsubmit=e=>{
        log.push([e instanceof SubmitEvent,e.submitter===save])
        e.preventDefault()
      }
      window.onhashchange=e=>log.push([e instanceof HashChangeEvent,e.oldURL,e.newURL])
    </script>`,
  )
  page.fill("input", "ignore")
  assert.equal(page.query("input").value, "initial")
  page.fill("input", "accepted")
  assert.equal(await page.click("#save"), null)
  await page.goto("#save")
  assert.deepEqual(await page.evaluate("log"), [
    [true, "insertReplacementText", "ignore"],
    [true, "insertReplacementText", "accepted"],
    [true, 0, 1, true],
    [true, true],
    [true, url, url + "#save"],
  ])
  assert.deepEqual(page.scriptErrors, [])
})

test("synthetic events preserve identity and fields through nested dispatch and passive listeners", async (t) => {
  const page = await fixture(t, "<button>Click</button>")
  const native = []
  page.document.addEventListener("picked", (event) =>
    native.push([event.defaultPrevented, event.clientX, event.ctrlKey]),
  )
  const values = await page.evaluate(`
    const button=document.querySelector("button")
    const seen=[]
    const mouse=new MouseEvent("picked",{cancelable:true,bubbles:true,clientX:41,ctrlKey:true})
    const key=new KeyboardEvent("typed",{cancelable:true,key:"x",code:"KeyX"})
    button.addEventListener("typed",{
      handleEvent(e){ e.preventDefault(); seen.push([e===key,e.key,e.code,e.defaultPrevented]) }
    },{passive:true})
    button.addEventListener("picked",e=>{
      seen.push([e===mouse,e.defaultPrevented,e.target===button,e.currentTarget===button])
      seen.push(button.dispatchEvent(key))
      e.extra=7
    })
    document.addEventListener("picked",e=>seen.push([e===mouse,e.extra,e.eventPhase]))
    mouse.preventDefault()
    seen.push(button.dispatchEvent(mouse))
    seen.push([mouse.target===button,mouse.currentTarget,mouse.eventPhase])
    seen
  `)
  assert.deepEqual(values, [
    [true, true, true, true],
    [true, "x", "KeyX", false],
    true,
    [true, 7, 3],
    false,
    [true, null, 0],
  ])
  assert.deepEqual(native, [[true, 41, true]])
  assert.deepEqual(page.scriptErrors, [])
})

test("a retained location, child list and HTML collections stay live while querySelectorAll is static", async (t) => {
  const page = await fixture(
    t,
    `
    <main><button class="save">A</button></main>
    <script>
      const here=location
      const main=document.querySelector("main")
      const kids=main.children, nodes=main.childNodes
      const byTag=main.getElementsByTagName("button"), byClass=document.getElementsByClassName("save")
      const snapshot=main.querySelectorAll("button")
    </script>`,
  )
  await page.goto("#contact")
  page.query("main").insertAdjacentHTML("beforeend", 'text<button id="second" class="save">B</button>')
  assert.deepEqual(
    await page.evaluate(`[
    here===document.location,here.hash,String(here),kids===main.children,
    kids.length, nodes.length, kids[1]===byTag.item(1), kids.namedItem("second").id,
    Array.from(byClass,b=>b.textContent),snapshot.length
  ]`),
    [true, "#contact", url + "#contact", true, 2, 3, true, "second", ["A", "B"], 1],
  )
  page.back()
  assert.deepEqual(
    await page.evaluate(`
    kids[0].remove()
    kids[0].classList.remove("save");
    [here.hash,byTag.length,byClass.length,nodes.length,kids.item(4),kids[8]===undefined]
  `),
    ["", 1, 0, 2, null, true],
  )
  assert.deepEqual(page.scriptErrors, [])
})

test("an invalid inline handler is isolated and live attributes follow guest and host edits", async (t) => {
  const page = await fixture(
    t,
    `
    <button onclick="bad(){}">Invalid</button>
    <button id="good" onclick="log.push('first')">Click</button>
    <script>const log=[]; const good=document.getElementById("good")</script>`,
  )
  assert.equal(page.scriptErrors.length, 1)
  assert.match(page.scriptErrors[0].message, /SyntaxError/)
  await page.click("#good")
  await page.evaluate('good.removeAttribute("onclick")')
  await page.click("#good")
  await page.evaluate(`good.setAttribute("onclick","log.push('new')");good.click()`)
  assert.equal(
    await page.evaluate(`const fn=()=>log.push("property");good.onclick=fn;good.onclick===fn`),
    true,
  )
  await page.click("#good")
  page.query("#good").setAttribute("onclick", "log.push('host')")
  page.query("#good").click()
  page.query("#good").removeAttribute("onclick")
  page.query("#good").click()
  await page.evaluate(`good.innerHTML='<span onclick="log.push(42)">42</span>'; good.firstChild.click()`)
  assert.deepEqual(await page.evaluate("log"), ["first", "new", "property", "host", 42])
  assert.equal(page.scriptErrors.length, 1)
})

test("readyState changes once before deferred code and once before body and window load", async (t) => {
  const page = await fixture(
    t,
    `
    <body onload="log.push('body:'+document.readyState)">
    <script>
      const log=[document.readyState]
      document.onreadystatechange=()=>log.push("state:"+document.readyState)
      document.addEventListener("DOMContentLoaded",()=>log.push("ready:"+document.readyState))
      window.addEventListener("load",()=>log.push("window:"+document.readyState))
    </script>
    <script src="one.js" defer></script>
    <script src="two.js" defer></script>`,
    { fetch: async (u) => new Response("log.push('" + u.pathname + ":'+document.readyState)") },
  )
  assert.deepEqual(await page.evaluate("log"), [
    "loading",
    "state:interactive",
    "/forms/one.js:interactive",
    "/forms/two.js:interactive",
    "ready:interactive",
    "state:complete",
    "body:complete",
    "window:complete",
  ])
  assert.equal(await page.evaluate("document.body.onload===window.onload"), true)
  assert.deepEqual(page.scriptErrors, [])
})

test("listener, timer and queued microtask failures are reported without dropping later work", async (t) => {
  const page = await fixture(
    t,
    `
    <button>Click</button><script>
      document.querySelector("button").onclick=async()=>{await Promise.resolve();throw Error("listener")}
      queueMicrotask(()=>{throw Error("microtask")})
    </script>`,
  )
  await page.click("button")
  assert.equal(
    await page.evaluate(`new Promise(resolve=>{
    setTimeout(async()=>{throw Error("timer")},0)
    setTimeout(()=>resolve("ok"),10)
  })`),
    "ok",
  )
  assert.deepEqual(
    page.scriptErrors.map((e) => e.message),
    ["Error: microtask", "Error: listener", "Error: timer"],
  )
})
