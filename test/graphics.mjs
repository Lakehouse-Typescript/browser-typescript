// Local integration checks use Poppler to inspect the rendered PDF.
import { test } from "node:test"
import { deepEqual, equal, notEqual, ok, match, doesNotMatch, throws } from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page, render, renderPDF } from "browser-typescript"

const viewport = { width: 240, height: 160 }
const html = "<!doctype html><style>body{margin:0}svg,img{display:block}</style>"
const js = { timeoutMs: 5000 }
const red = [255, 0, 0, 255],
  blue = [0, 0, 255, 255],
  white = [255, 255, 255, 255]
async function open(t, source, options = { graphics: true }) {
  const page = new Page({ viewport, ...options })
  t.after(() => page.close())
  await page.setContent(html + source)
  deepEqual(page.errors, [])
  deepEqual(page.scriptErrors, [])
  return page
}
function command(name, args, input) {
  return execFileSync(name, args, { input, maxBuffer: 16 * 1024 * 1024 })
}
function print(pdf) {
  return command("pdftoppm", ["-singlefile", "-png", "-r", "96", "-"], pdf)
}
async function pixels(bytes) {
  const image = await loadImage(bytes),
    ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return (x, y) => [...ctx.getImageData(x, y, 1, 1).data]
}
async function outputs(page) {
  return Promise.all(
    [page.screenshot(), page.screenshot({ renderer: "skia-typescript" }), print(await page.pdf())].map(
      pixels,
    ),
  )
}
function near(value, want, epsilon = 1e-6) {
  ok(Math.abs(value - want) <= epsilon, `${value} should be within ${epsilon} of ${want}`)
}
function rect(actual, expected) {
  for (const [key, value] of Object.entries(expected)) near(actual[key], value)
}
const rotation = `<style>
#r{position:absolute;left:40px;top:50px;width:120px;height:60px;transform:rotate(90deg);background:salmon}
#b{position:absolute;left:10px;top:10px;width:30px;height:10px;background:blue;transform:scale(2);transform-origin:left top}
</style><div id=r><div id=b></div></div>`

test("nested transforms agree across client metrics, hit tests, inspection, both PNG paths and print", async (t) => {
  const page = await open(t, rotation, { compositor: true })
  const b = page.query("#b")
  rect(page.boundingBox("#r"), { x: 70, y: 20, width: 60, height: 120 })
  const expected = { x: 100, y: 30, width: 20, height: 60 }
  rect(page.boundingBox(b), expected)
  rect(b.getBoundingClientRect(), expected)
  rect(b.getClientRects().item(0), expected)
  equal(page.query("#r").offsetWidth, 120)
  equal(b.offsetWidth, 30)
  rect(page.inspect(b).paint.visibleRect, expected)
  equal(page.inspect(b).layout.transform.a, 2)
  equal(page.hitTest(110, 45), b)
  notEqual(page.hitTest(55, 65), b)
  let clicked
  b.onclick = (event) => {
    clicked = [event.clientX, event.clientY]
  }
  await page.clickAt(110, 45)
  deepEqual(clicked, [110, 45])
  for (const at of await outputs(page)) {
    deepEqual(at(110, 45), blue)
    deepEqual(at(55, 65), white)
  }
})

test("rotated clipping, rounded corners and an isolated translucent group share local coordinates", async (t) => {
  const page = await open(
    t,
    `<style>
  main{position:absolute;left:60px;top:30px;width:80px;height:60px;overflow:hidden;border-radius:12px;transform:rotate(90deg);opacity:.5}
  section{position:absolute;left:-30px;top:-20px;width:150px;height:100px;background:blue}
  </style><main><section></section></main>`,
  )
  equal(page.hitTest(100, 60).localName, "section")
  for (const [x, y] of [
    [71, 21],
    [63, 60],
    [100, 107],
  ])
    notEqual(page.hitTest(x, y)?.localName, "section")
  for (const at of await outputs(page)) {
    near(at(100, 60)[0], 127, 2)
    equal(at(100, 60)[2], 255)
    deepEqual(at(71, 21), white)
    deepEqual(at(63, 60), white)
  }
})

test("offscreen siblings, singular matrices, individual transforms and text ranges follow their projected bounds", async (t) => {
  const page = await open(
    t,
    `<style>i{display:block;position:absolute;width:20px;height:20px;left:600px;top:8px}
    #target{translate:calc(-500px + 50%) 10px;scale:2;transform-origin:0 0;background:red}
    #flat{left:110px;background:blue;transform:scale(0)}
    #label{position:absolute;left:10px;top:90px;transform:translate(80px,10px) scale(2);transform-origin:top left}
    </style>${"<i></i>".repeat(40)}<i id=target></i><i id=flat></i><div id=label>Atlas</div>`,
  )
  rect(page.boundingBox("#target"), { x: 110, y: 18, width: 40, height: 40 })
  equal(page.hitTest(116, 21).id, "target")
  equal(page.boundingBox("#flat").width, 0)
  const [found] = page.find("Atlas")
  near(found.x, 90)
  ok(found.width > 50)
  equal(page.hitTest(found.x + 5, found.y + 5).id, "label")
  for (const renderer of ["native", "skia-typescript"])
    deepEqual((await pixels(page.screenshot({ renderer })))(116, 21), red)
})

test("fixed children use a transformed containing block while viewport-fixed layers stay in place", async (t) => {
  const page = await open(
    t,
    `<style>
  body{height:800px}main{position:absolute;left:20px;top:120px;width:60px;height:40px;transform:scale(2);transform-origin:left top}
  aside,nav{position:fixed;top:5px;left:10px;width:15px;height:15px;background:red}
  nav{transform:translateX(160px);background:blue}</style><main><aside></aside></main><nav></nav>`,
  )
  page.scrollTo(0, 100)
  rect(page.query("aside").getBoundingClientRect(), { x: 40, y: 30, width: 30, height: 30 })
  rect(page.query("nav").getBoundingClientRect(), { x: 170, y: 5, width: 15, height: 15 })
  equal(page.hitTest(52, 42).localName, "aside")
  equal(page.hitTest(180, 12).localName, "nav")
  const at = await pixels(page.screenshot())
  deepEqual(at(52, 42), red)
  deepEqual(at(180, 12), blue)
})

const motion = `<style>
@keyframes travel{from{transform:translateX(0)}to{transform:translateX(160px)}}
#tile{width:40px;height:40px;background:red;animation:travel 1s linear both}
@media print{#tile{background:blue}}
</style><div id=tile></div>`
test("CSS time is repeatable, print samples the same animation, and playback holds across a style edit", async (t) => {
  const page = await open(t, motion)
  const [a] = page.getAnimations("#tile")
  equal(a.animationName, "travel")
  equal(page.getAnimations()[0], a)
  equal(page.query("#tile").getAnimations()[0], a)
  const first = page.screenshot({ time: 500 })
  equal(page.currentTime, 500)
  near(page.boundingBox("#tile").x, 80)
  equal(page.document.timeline.currentTime, 500)
  equal(page.hitTest(91, 12).id, "tile")
  page.seek(1000)
  near(page.boundingBox("#tile").x, 160)
  deepEqual(page.screenshot({ time: 500 }), first)
  const pdf = await page.pdf({ time: 250 })
  equal(page.currentTime, 250)
  deepEqual((await pixels(print(pdf)))(48, 10), blue)
  deepEqual((await pixels(page.screenshot()))(48, 10), red)
  equal(page.getAnimations()[0], a)
  a.pause()
  page.seek(900)
  near(page.boundingBox("#tile").x, 40)
  page.query("#tile").style.animationDuration = "2s"
  near(page.boundingBox("#tile").x, 20)
  a.play()
  page.seek(1150)
  near(page.boundingBox("#tile").x, 40)
  page.query("#tile").style.animation = "none"
  equal(page.getAnimations().length, 0)
  equal(a.playState, "idle")
  page.query("#tile").style.removeProperty("animation")
  page.seek(1400)
  near(page.boundingBox("#tile").x, 40)
})

test("host animations support timing edits, reverse, finish and cancellation", async (t) => {
  const page = await open(t, '<div style="width:20px;height:30px"></div>', { animations: true })
  const a = page.animate("div", { width: ["20px", "120px"] }, { duration: 1000, fill: "both" })
  equal(a.effect.target, page.query("div"))
  equal(page.document.getAnimations()[0], a)
  page.seek(400)
  near(page.boundingBox("div").width, 60)
  a.effect.setKeyframes([{ width: "40px" }, { width: "140px" }])
  near(page.boundingBox("div").width, 80)
  a.reverse()
  page.seek(500)
  near(a.currentTime, 300)
  near(page.boundingBox("div").width, 70)
  a.finish()
  near(page.boundingBox("div").width, 40)
  a.cancel()
  equal(a.currentTime, null)
  equal(page.getAnimations().length, 0)
  near(page.boundingBox("div").width, 20)
})

test("page scripts preserve animation identity, infinite timing and one batch of frame callbacks per seek", async (t) => {
  const page = await open(
    t,
    `<div style="width:10px;height:20px"></div><script>
    const box=document.querySelector("div"), log=[]
    const a=box.animate({width:["10px","110px"]},{duration:1000,iterations:Infinity})
    a.id="ride"
    const unused=requestAnimationFrame(()=>log.push(-1));cancelAnimationFrame(unused)
    requestAnimationFrame(t=>{log.push(t,document.timeline.currentTime,box.offsetWidth); requestAnimationFrame(t=>log.push(t))})
    </script>`,
    { animations: true, javaScript: js },
  )
  const host = [],
    w = page.document.defaultView
  const unused = w.requestAnimationFrame(() => host.push(-1))
  w.cancelAnimationFrame(unused)
  w.requestAnimationFrame((time) => {
    host.push(time)
    w.requestAnimationFrame((time) => host.push(time))
  })
  page.seek(500)
  deepEqual(await page.evaluate("log"), [500, 500, 60])
  deepEqual(host, [500])
  deepEqual(
    await page.evaluate(
      "[a===document.getAnimations()[0],a===box.getAnimations()[0],a.effect.target===box,a.timeline===document.timeline,a.effect.getTiming().iterations===Infinity,a.currentTime,a.id,a instanceof Animation]",
    ),
    [true, true, true, true, true, 500, "ride", true],
  )
  await page.evaluate("a.effect.updateTiming({iterations:Infinity,duration:500});a.pause();a.currentTime=125")
  page.seek(1500)
  deepEqual(host, [500, 1500])
  deepEqual(await page.evaluate("log"), [500, 500, 60, 1500])
  equal(await page.evaluate("box.offsetWidth"), 35)
  equal(page.getAnimations()[0].effect.getTiming().iterations, Infinity)
  await page.setContent("<p>Second document</p>", { url: "https://example.org/page2" })
  equal(page.currentTime, 0)
  equal(page.getAnimations().length, 0)
  page.back()
  equal(page.currentTime, 1500)
  equal(await page.evaluate("a.playState"), "paused")
  deepEqual(page.scriptErrors, [])
})

test("live SVG paint uses presentation attributes, CSS keyframes and the current text color", async (t) => {
  const page = await open(
    t,
    `<style>
    @keyframes tint{from{fill:red}to{fill:blue}} #moving{animation:tint 1s linear both}
    </style><svg width="120" height="40" viewBox="0 0 120 40" style="color:blue">
    <rect id="moving" width="40" height="40"/><rect id="still" x="40" width="40" height="40" fill="red"/>
    <rect x="80" width="40" height="40" fill="currentColor"/></svg>`,
  )
  const first = await pixels(page.screenshot())
  deepEqual(first(20, 20), red)
  deepEqual(first(60, 20), red)
  deepEqual(first(100, 20), blue)
  page.query("#still").setAttribute("fill", "blue")
  page.seek(500)
  for (const at of await outputs(page)) {
    const [r, g, b] = at(20, 20)
    near(r, 128, 1)
    near(b, 128, 1)
    equal(g, 0)
    deepEqual(at(60, 20), blue)
    deepEqual(at(100, 20), blue)
  }
  equal(page.query("#moving").getAttribute("fill"), null)
  deepEqual((await pixels(page.screenshot({ time: 1000 })))(20, 20), blue)
})

test("nonuniform CSS scale is applied after SVG viewport fitting on all backends", async (t) => {
  const page = await open(
    t,
    `<svg width="40" height="40" viewBox="0 0 40 40" style="transform:scale(3,1);transform-origin:top left">
    <path fill="blue" d="M0 0H40V40H0Z"/></svg>`,
  )
  for (const at of await outputs(page)) {
    deepEqual(at(6, 20), blue)
    deepEqual(at(110, 20), blue)
    deepEqual(at(123, 20), white)
  }
})

test("data URL gradients retain vector geometry beside selectable text and a rotated web link", async (t) => {
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
    <defs><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
    <rect width="100" height="50" fill="url(#g)"/></svg>`
  const page = await open(
    t,
    `<img src="data:image/svg+xml,${encodeURIComponent(source)}">
  <a style="display:block;width:80px;transform:rotate(5deg)" href="https://example.org/atlas">Map key</a>`,
    { svg: true, compositor: true },
  )
  const pdf = await page.pdf()
  doesNotMatch(command("pdfimages", ["-list", "-"], pdf).toString(), /^\s*\d+\s+\d+\s+/m)
  match(command("pdftotext", ["-", "-"], pdf).toString(), /Map\s*key/)
  match(command("pdfinfo", ["-url", "-"], pdf).toString(), /https:\/\/example.org\/atlas/)
  for (const at of await outputs(page)) {
    near(at(25, 12)[0], 190, 4)
    near(at(75, 12)[2], 192, 4)
  }
})

test("standalone -h shows help and -h with a value sets the viewport height", async () => {
  const cli = (args, input) => command(process.execPath, ["dist/cli.js", ...args], input)
  deepEqual(cli(["-h"]), cli(["--help"]))
  const png = cli(["render", "-", "-", "-w", "120", "-h", "64"], "<p>Hello</p>")
  const image = await loadImage(png)
  deepEqual([image.width, image.height], [120, 64])
})

test("one-shot capture and CLI share the timeline and support separate feature flags", async () => {
  const source = html + motion,
    options = { viewport, compositor: true, time: 500 }
  const png = await render(source, options)
  deepEqual((await pixels(png))(90, 10), red)
  deepEqual((await pixels(print(await renderPDF(source, options))))(90, 10), blue)
  const args = [
    "dist/cli.js",
    "render",
    "-",
    "-",
    "--graphics",
    "--width",
    "240",
    "--height",
    "160",
    "--time",
    "500",
  ]
  deepEqual(command(process.execPath, args, source), Buffer.from(png))
  const invalid = spawnSync(process.execPath, [...args.slice(0, -1), "-1"], { input: source })
  equal(invalid.status, 1)
  equal(invalid.stdout.length, 0)
  const info = JSON.parse(
    command(
      process.execPath,
      ["dist/cli.js", "inspect", "-", "--compositor", "--time", "500", "-s", "#tile"],
      source,
    ),
  )
  near(info.elements[0].box.x, 80)
})

test("explicit switches override the group and invalid times leave the timeline intact", async (t) => {
  const page = await open(t, motion, { graphics: true, animations: false })
  equal(page.getAnimations().length, 0)
  throws(() => page.seek(100), /Enable animations/)
  throws(() => page.animate("#tile", {}, 200), /Enable animations/)
  const timed = await open(t, motion, { animations: true })
  timed.seek(250)
  for (const n of [NaN, Infinity, -1]) throws(() => timed.seek(n), RangeError)
  equal(timed.currentTime, 250)
  for (const key of ["graphics", "compositor", "svg", "animations"])
    throws(() => new Page({ [key]: 1 }), TypeError)
})

test("inline SVG recovers from zero sizes and incomplete edits without losing the rest of the page", async (t) => {
  const page = await open(
    t,
    `<style>.mark{color:red}.off{display:none}</style>
  <svg width="40" height="40" viewBox="0 0 40 40"><rect class="mark" width="40" height="40" fill="currentColor"/></svg>
  <div style="position:absolute;left:60px;top:0;width:40px;height:40px;background:blue"></div>`,
    { svg: true },
  )
  const svg = page.query("svg"),
    mark = page.query("rect")
  deepEqual((await pixels(page.screenshot()))(10, 10), red)
  mark.classList.add("off")
  deepEqual((await pixels(page.screenshot()))(10, 10), white)
  mark.classList.remove("off")
  svg.setAttribute("width", "0")
  deepEqual((await pixels(page.screenshot()))(10, 10), white)
  deepEqual(page.errors, [])
  svg.setAttribute("width", "40")
  svg.setAttribute("viewBox", "0 0 -5 40")
  for (const at of await outputs(page)) {
    deepEqual(at(10, 10), white)
    deepEqual(at(70, 10), blue)
  }
  equal(page.errors.length, 1)
  match(page.errors[0].message, /viewBox/)
  svg.setAttribute("viewBox", "0 0 40 40")
  mark.setAttribute("fill", "url(#incomplete)")
  deepEqual((await pixels(page.screenshot()))(10, 10), white)
  equal(page.errors.length, 1)
  mark.setAttribute("fill", "currentColor")
  deepEqual((await pixels(page.screenshot()))(10, 10), red)
  deepEqual(page.errors, [])
})

test("delayed stepped playback respects important declarations and inherited style", async (t) => {
  const page = await open(
    t,
    `<style>
 @keyframes grow{from{width:40px;color:red;height:10px} to{width:120px;color:blue;height:90px}}
 .on{animation:grow 1s steps(4,end) 200ms 2 alternate both}
 main{height:30px!important}strong{color:green}
 </style><main class=on><span>Atlas</span><strong>Guide</strong></main>`,
    { animations: true },
  )
  const [a] = page.getAnimations()
  for (const [time, width] of [
    [0, 40],
    [449, 40],
    [450, 60],
    [700, 80],
    [1200, 120],
    [1700, 80],
    [2200, 40],
  ]) {
    page.seek(time)
    rect(page.boundingBox("main"), { width, height: 30 })
    equal(page.style("span").color, page.style("main").color)
    equal(page.style("strong").color, "green")
  }
  page.query("main").classList.remove("on")
  equal(page.getAnimations().length, 0)
  equal(a.playState, "idle")
})

test("a rotated overflow axis clips horizontally in local space and preserves the other axis", async (t) => {
  const page = await open(
    t,
    `<style>
 main{position:absolute;left:100px;top:20px;width:30px;height:30px;transform-origin:top left;transform:rotate(90deg);overflow-x:clip;overflow-y:visible}
 aside{position:absolute;left:-15px;top:-60px;width:80px;height:125px;background:red}
 </style><main><aside></aside></main>`,
    { compositor: true },
  )
  equal(page.hitTest(147, 32).localName, "aside")
  notEqual(page.hitTest(147, 10)?.localName, "aside")
  for (const at of await outputs(page)) {
    deepEqual(at(147, 32), red)
    deepEqual(at(147, 10), white)
    deepEqual(at(55, 32), red)
  }
})

const svgURL = (content, attributes = "") =>
  "data:image/svg+xml," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${content}</svg>`)

test("SVG resources retain intrinsic sizing and produce pixels only for visible raster draws", async (t) => {
  const { SVGDocument } = await import("browser-typescript/svg")
  const raster = t.mock.method(SVGDocument.prototype, "toImage")
  const art = svgURL('<rect width="30" height="20" fill="red"/>', 'viewBox="0 0 30 20"')
  const fallback = svgURL('<rect width="300" height="150" fill="blue"/>')
  const page = await open(
    t,
    `<img id="art" width="120" src="${art}"><img id="fallback" width="120" src="${fallback}">
 <img style="display:none" src="${svgURL('<circle r="50"/>', 'width="800" height="600"')}">`,
    { svg: true },
  )
  const img = page.query("#art")
  deepEqual([img.naturalWidth, img.naturalHeight, img.complete, img.currentSrc], [225, 150, true, art])
  const other = page.query("#fallback")
  deepEqual([other.naturalWidth, other.naturalHeight], [300, 150])
  rect(page.boundingBox(img), { x: 0, y: 0, width: 120, height: 80 })
  rect(page.boundingBox(other), { x: 0, y: 80, width: 120, height: 60 })
  equal(raster.mock.callCount(), 0)
  const pdf = await page.pdf()
  doesNotMatch(command("pdfimages", ["-list", "-"], pdf).toString(), /^\s*\d+\s+\d+\s+/m)
  const skia = page.screenshot({ renderer: "skia-typescript" })
  equal(raster.mock.callCount(), 0)
  const native = page.screenshot()
  deepEqual(
    raster.mock.calls.map((call) => call.arguments[0]),
    [
      { width: 120, height: 80 },
      { width: 120, height: 60 },
    ],
  )
  for (const image of [native, skia, print(pdf)]) {
    const at = await pixels(image)
    deepEqual(at(60, 40), red)
    deepEqual(at(60, 110), blue)
    deepEqual(at(160, 40), white)
  }
})

test("canvas draws a hidden SVG at intrinsic dimensions and reuses its pixels for patterns", async (t) => {
  const { SVGDocument } = await import("browser-typescript/svg")
  const raster = t.mock.method(SVGDocument.prototype, "toImage")
  const art = svgURL(
    '<rect width="20" height="20" fill="red"/><rect x="20" width="20" height="20" fill="blue"/>',
    'width="40" height="20"',
  )
  const page = await open(
    t,
    `<img id="source" style="display:none;width:200px" src="${art}"><canvas style="display:block" width="100" height="30"></canvas>`,
    { svg: true, canvas: true, javaScript: js },
  )
  const source = page.query("img")
  const ctx = page.query("canvas").getContext("2d")
  equal(raster.mock.callCount(), 0)
  ctx.drawImage(source, 20, 0, 20, 20, 0, 0, 20, 20)
  await page.evaluate(`
 const ctx=document.querySelector("canvas").getContext("2d")
 ctx.fillStyle=ctx.createPattern(document.querySelector("#source"),"repeat")
 ctx.fillRect(40,0,60,20)
 `)
  deepEqual(
    raster.mock.calls.map((call) => call.arguments[0]),
    [{ width: 40, height: 20 }],
  )
  for (const at of await outputs(page)) {
    deepEqual(at(10, 10), blue)
    deepEqual(at(30, 10), white)
    deepEqual(at(50, 10), red)
    deepEqual(at(70, 10), blue)
    deepEqual(at(90, 10), red)
  }
})

test("deferred SVG rasterization preserves load-time validation and asset budgets", async (t) => {
  const { SVGDocument } = await import("browser-typescript/svg")
  const raster = t.mock.method(SVGDocument.prototype, "toImage", () => {
    throw Error("Unexpected rasterization")
  })
  const page = new Page({ viewport, svg: true })
  t.after(() => page.close())
  await page.setContent(
    html +
      `
   <svg width="10" height="10"><use href="#missing"/></svg>
   <svg width="16385" height="1"></svg>
   <svg width="4097" height="4096"></svg>`,
  )
  equal(page.errors.length, 3)
  match(page.errors[0].message, /Unknown local SVG reference/)
  for (const error of page.errors.slice(1)) match(error.message, /pixel limit/)
  await page.setContent(
    html +
      `
   <svg width="4096" height="4096"></svg><svg width="4096" height="4096"></svg>
   <svg width="1" height="1"></svg>`,
  )
  equal(page.errors.length, 1)
  match(page.errors[0].message, /pixel limit/)
  const small = new Page({ svg: true, maxAssetBytes: 32 })
  t.after(() => small.close())
  await small.setContent(html + '<svg width="4" height="4"><rect width="4" height="4"/></svg>')
  equal(small.errors.length, 1)
  match(small.errors[0].message, /asset byte limit/)
  equal(raster.mock.callCount(), 0)
})
