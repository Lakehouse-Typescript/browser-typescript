// Local integration suite. Run after linking the rendering packages and installing Poppler.
import { deepEqual, equal, match, doesNotMatch, ok, rejects, throws } from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page, renderPDF } from "browser-typescript"

const viewport = { width: 320, height: 120 }
const textLayout = "text-layout-typescript"
const html = "<!doctype html><style>body{margin:0}canvas{display:block}</style>"
const run = (name, args, input) => execFileSync(name, args, { input, maxBuffer: 16 * 1024 * 1024 })
const info = (pdf, ...args) => run("pdfinfo", [...args, "-"], pdf).toString()
const text = (pdf) => run("pdftotext", ["-layout", "-", "-"], pdf).toString()
const render = (pdf) => run("pdftoppm", ["-singlefile", "-png", "-r", "96", "-"], pdf)
async function pixels(bytes) {
  const image = await loadImage(bytes)
  const ctx = createCanvas(image.width, image.height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
}
const red = [255, 0, 0, 255],
  blue = [0, 0, 255, 255],
  white = [255, 255, 255, 255]

test("a live 2D context paints into both screenshots and the PDF, then resets on attribute changes", async (t) => {
  const page = new Page({ viewport, canvas: true })
  t.after(() => page.close())
  await page.setContent(html + '<canvas width="40" height="20" style="width:80px"></canvas>')
  const el = page.query("canvas")
  const ctx = el.getContext("2d")
  equal(ctx.canvas, el)
  equal(el.getContext("2d"), ctx)
  equal(el.getContext("webgl"), null)
  equal(ctx.fillRect, ctx.fillRect)
  ok(ctx instanceof page.document.defaultView.CanvasRenderingContext2D)
  deepEqual(page.boundingBox(el), { x: 0, y: 0, width: 80, height: 40 })
  ctx.fillStyle = "red"
  ctx.fillRect(0, 0, 40, 20)
  for (const renderer of ["native", "skia-typescript"]) {
    const at = await pixels(page.screenshot({ renderer }))
    deepEqual(at(65, 31), red)
    deepEqual(at(95, 31), white)
  }
  const pdf = await page.pdf()
  deepEqual((await pixels(render(pdf)))(65, 31), red)
  match(run("pdfimages", ["-list", "-"], pdf).toString(), /image\s+40\s+20/)
  const url = el.toDataURL()
  match(url, /^data:image\/png;base64,/)
  const blob = await new Promise((resolve) => el.toBlob(resolve))
  equal(blob.type, "image/png")
  equal(blob.size, Buffer.from(url.split(",")[1], "base64").length)
  ctx.fillStyle = "blue"
  ctx.fillRect(0, 0, 40, 20)
  deepEqual((await pixels(page.screenshot()))(65, 31), blue)
  el.width = el.width
  equal(el.getContext("2d"), ctx)
  deepEqual([...ctx.getImageData(0, 0, 1, 1).data], [0, 0, 0, 0])
  deepEqual((await pixels(page.screenshot()))(65, 31), white)
  el.setAttribute("height", "30")
  equal(page.boundingBox(el).height, 60)
  ctx.fillRect(0, 0, 40, 30)
  deepEqual((await pixels(page.screenshot()))(65, 50), [0, 0, 0, 255])
  el.width = 0
  equal(el.toDataURL(), "data:,")
  equal(await new Promise((resolve) => el.toBlob(resolve)), null)
  el.width = 32769
  throws(() => ctx.clearRect(0, 0, 1, 1), /Canvas exceeds/)
  el.width = 20
  equal(el.getContext("2d"), ctx)
})

test("page scripts draw paths, gradients, pixels and other canvases and preserve the result in history", async (t) => {
  const page = new Page({ viewport, canvas: true, javaScript: { timeoutMs: 5000 }, textLayout })
  t.after(() => page.close())
  await page.setContent(
    html +
      `<canvas id="to" width="48" height="20"></canvas><canvas id="from" width="8" height="8"></canvas>
    <button>Blue</button><script>
    const c=document.querySelector("#to"),ctx=c.getContext("2d")
    const path=new Path2D("M0 0 H16 V16 H0Z"),gradient=ctx.createLinearGradient(0,0,16,0)
    gradient.addColorStop(0,"red")
    gradient.addColorStop(1,"red")
    ctx.fillStyle=gradient
    ctx.fill(path)
    const shifted=new Path2D()
    shifted.addPath(path,{e:30,f:0})
    ctx.fill(shifted)
    const from=document.querySelector("#from"),src=from.getContext("2d")
    src.fillStyle="blue"
    src.fillRect(0,0,8,8)
    ctx.drawImage(from,20,0)
    const rgba=ctx.createImageData(1,1)
    rgba.data.set([33,44,55,255])
    ctx.putImageData(rgba,44,8)
    document.querySelector("button").onclick=()=>{ctx.fillStyle="blue";ctx.fill(path)}
    </script>`,
    { url: "https://example.org/one" },
  )
  deepEqual(page.scriptErrors, [])
  deepEqual(
    await page.evaluate(`[c.width,c.height,ctx.canvas===c,ctx===c.getContext("2d"),ctx.fillStyle===gradient,
    ctx.measureText("Hello").width>0,ctx.isPointInPath(path,4,4),Array.from(ctx.getImageData(44,8,1,1).data),
    c.toDataURL().startsWith("data:image/png;base64,")]`),
    [48, 20, true, true, true, true, true, [33, 44, 55, 255], true],
  )
  const before = await pixels(page.screenshot({ renderer: "skia-typescript" }))
  deepEqual(before(4, 4), red)
  deepEqual(before(23, 3), blue)
  deepEqual(before(36, 3), red)
  await page.click("button")
  deepEqual((await pixels(page.screenshot()))(4, 4), blue)
  await page.setContent("<p>Another page</p>", { url: "https://example.org/two" })
  equal(page.back().url, "https://example.org/one")
  deepEqual((await pixels(page.screenshot()))(4, 4), blue)
  await rejects(page.evaluate("ctx.getImageData(0,0,513,512)"), /262144/)
  await page.evaluate("c.width=c.width")
  deepEqual((await pixels(page.screenshot()))(4, 4), white)
})

test("drawImage reads the image loaded by the page resource policy", async (t) => {
  const page = new Page({ viewport, canvas: true, javaScript: true })
  t.after(() => page.close())
  const tile = createCanvas(4, 4)
  const pen = tile.getContext("2d")
  pen.fillStyle = "blue"
  pen.fillRect(0, 0, 4, 4)
  await page.setContent(
    html +
      `<canvas width="20" height="20"></canvas><img src="${tile.toDataURL()}">
    <script>document.querySelector("canvas").getContext("2d").drawImage(document.querySelector("img"),0,0,20,20)</script>`,
  )
  deepEqual(page.errors, [])
  deepEqual(page.scriptErrors, [])
  deepEqual((await pixels(page.screenshot()))(8, 8), blue)
})

test("print CSS, metadata, embedded text, links and forced page breaks preserve the screen state", async (t) => {
  const page = new Page({ viewport, textLayout })
  t.after(() => page.close())
  await page.setContent(
    `<!doctype html><title>Travel</title>
    <style>body{margin:0;font:16px/20px Arial}section{height:80px}footer{height:100px;break-before:page}
    .paper{display:none}@media print and (min-width:300px){.paper{display:block}.ui{display:none}}</style>
    <section><div class="paper">Print summary</div><div class="ui">Screen only</div>
    <a href="#details">Jump</a> <a href="/trail">Trail</a> <a href="javascript:void(0)">Skip</a></section>
    <footer id="details">Details</footer>`,
    { url: "https://example.org/start" },
  )
  page.scrollTo(0, 50)
  const prior = page.screenshot(),
    pos = page.scrollPosition
  const print = await page.pdf({ format: { width: 340, height: 140 }, margin: 10, author: "Field Atlas" })
  const report = info(print)
  match(report, /Title:\s+Travel/)
  match(report, /Author:\s+Field Atlas/)
  match(report, /Pages:\s+2\b/)
  match(report, /Page size:\s+340 x 140 pts/)
  match(info(print, "-dests"), /\n\s*2\s+\[ XYZ/)
  const urls = info(print, "-url")
  ok(urls.includes("https://example.org/trail"))
  doesNotMatch(urls, /javascript:/)
  const content = text(print)
  match(content, /Print summary[\s\S]+\fDetails/)
  equal(content.split("Details").length, 2)
  doesNotMatch(content, /Screen only/)
  match(run("pdffonts", ["-"], print).toString(), /LiberationSans.*yes\s+yes\s+yes/)
  const screen = await page.pdf({ media: "screen" })
  match(text(screen), /Screen only/)
  doesNotMatch(text(screen), /Print summary/)
  match(info(screen), /Pages:\s+1\b/)
  match(info(screen), /Page size:\s+240 x 135 pts/)
  deepEqual(page.scrollPosition, pos)
  ok(Buffer.from(prior).equals(page.screenshot()))
  equal(page.style(".paper").display, "none")
  page.query("footer").textContent = "Updated"
  match(text(await page.pdf()), /Updated/)
})

test("line breaks and break-inside keep short blocks together on small sheets", async () => {
  const pdf = await renderPDF(
    html +
      `<div style="height:75px">Start</div>
    <div style="break-inside:avoid;height:65px;font:16px/20px Arial">First<br>Second<br>Third</div>`,
    {
      viewport: { width: 320, height: 100 },
      format: { width: 320, height: 100 },
    },
  )
  const pages = text(pdf)
    .split("\f")
    .map((s) => s.trim())
  equal(pages[0], "Start")
  match(pages[1], /^First\s+Second\s+Third$/)
})

test("text shaping uses caller-supplied fonts across PNG backends and subsets them for print", async (t) => {
  const fonts = ["Arabic", "Devanagari"].map((family) => ({
    family,
    data: readFileSync(
      new URL("../../text-layout-typescript/test/fonts/NotoSans" + family + "-Regular.ttf", import.meta.url),
    ),
  }))
  const page = new Page({ viewport, textLayout: { fonts } })
  t.after(() => page.close())
  await page.setContent(
    html +
      `<div style="font:24px/34px Arial">Field Atlas</div>
    <div style="font:24px/34px Arabic;direction:rtl">مرحبا</div>
    <div style="font:24px/34px Devanagari">नमस्ते</div>`,
  )
  for (const word of ["Field Atlas", "مرحبا", "नमस्ते"]) {
    const [box] = page.find(word)
    ok(box.width > 20)
    for (const renderer of ["native", "skia-typescript"]) {
      const pixel = await pixels(page.screenshot({ renderer }))
      let ink = 0
      for (let y = Math.max(0, Math.floor(box.y)); y < box.y + box.height; y += 2)
        for (let x = Math.floor(box.x); x < box.x + box.width; x += 2) if (pixel(x, y)[0] < 200) ink++
      ok(ink > 10, word + " in " + renderer)
    }
  }
  const pdf = await page.pdf()
  const report = run("pdffonts", ["-"], pdf).toString()
  match(report, /NotoSansArabic/)
  match(report, /NotoSansDevanagari/)
  match(text(pdf), /Field Atlas/)
})

test("the installed CLI writes only PDF bytes on stdout and validates options", async () => {
  const proc = spawnSync(
    process.execPath,
    [
      "dist/cli.js",
      "pdf",
      "-",
      "-",
      "--format",
      "Letter",
      "--margin",
      "24",
      "--javascript",
      "--canvas",
      "--text-layout",
      textLayout,
    ],
    {
      input:
        html +
        `<canvas width="40" height="20"></canvas><p>Ready</p><script>console.log("page log");document.querySelector("canvas").getContext("2d").fillRect(0,0,20,20)</script>`,
    },
  )
  equal(proc.status, 0, proc.stderr.toString())
  equal(proc.stdout.subarray(0, 5).toString(), "%PDF-")
  match(info(proc.stdout), /612 x 792 pts/)
  match(text(proc.stdout), /Ready/)
  for (const options of [
    { margin: -1 },
    { format: "unknown" },
    { format: "A4", margin: 400 },
    { media: "speech" },
  ])
    await rejects(renderPDF(html, options), /margin|dimension|media/)
  const invalid = spawnSync(process.execPath, ["dist/cli.js", "pdf", "-", "-", "--scale", "2"], {
    input: html,
  })
  equal(invalid.status, 1)
  equal(invalid.stdout.length, 0)
  match(invalid.stderr.toString(), /Image options/)
})

test("directional alignment and partial search follow visual glyph positions", async (t) => {
  const data = readFileSync(
    new URL("../../text-layout-typescript/test/fonts/NotoSansHebrew-Regular.ttf", import.meta.url),
  )
  const page = new Page({
    viewport: { width: 400, height: 100 },
    textLayout: { fonts: [{ family: "Hebrew", data }] },
  })
  t.after(() => page.close())
  await page.setContent(
    html + '<div dir="rtl" style="font:24px/36px Hebrew;text-align:start">שלום עולם</div>',
  )
  let [first] = page.find("שלום")
  let [last] = page.find("עולם")
  ok(Math.abs(first.x + first.width - 400) < 0.05)
  ok(last.x + last.width < first.x)
  ok(page.find("ש")[0].x > page.find("ם")[0].x)
  equal(page.text(), "שלום עולם")
  page.query("div").style.textAlign = "end"
  ;[last] = page.find("עולם")
  ok(Math.abs(last.x) < 0.05)
  page.query("div").dir = "ltr"
  page.query("div").textContent = "One שלום 123 A"
  ;[first] = page.find("שלום")
  ok(page.find("123")[0].x < first.x)
  equal(page.text(), "One שלום 123 A")
  page.query("div").innerHTML = "<span>ABC</span><b>אבג</b><span>123</span>"
  equal(page.text(), "ABCאבג123")
  ok(page.find("123")[0].x < page.find("אבג")[0].x)
})

test("Chart.js draws and updates an HTML canvas from the host", async (t) => {
  const { createRequire } = await import("node:module")
  const Chart = createRequire(new URL("../../canvas-typescript/package.json", import.meta.url))(
    "chart.js/auto",
  )
  const page = new Page({
    viewport: { width: 400, height: 240 },
    renderer: "skia-typescript",
    textLayout,
    canvas: true,
  })
  t.after(() => page.close())
  await page.setContent(html + '<canvas width="400" height="240"></canvas>')
  const element = page.query("canvas")
  const chart = new Chart(element, {
    type: "bar",
    data: { labels: ["Spring", "Summer"], datasets: [{ data: [10, 60], backgroundColor: "#0c776c" }] },
    options: {
      animation: false,
      responsive: false,
      plugins: { legend: { display: false } },
      scales: { y: { min: 0, max: 70 } },
    },
  })
  try {
    equal(chart.canvas, element)
    const initial = await pixels(page.screenshot())
    deepEqual(initial(120, 115), white)
    chart.data.datasets[0].data[0] = 55
    chart.update("none")
    for (const bytes of [page.screenshot(), render(await page.pdf())]) {
      const at = await pixels(bytes)
      deepEqual(at(120, 115), [12, 119, 108, 255])
    }
  } finally {
    chart.destroy()
  }
})

test("fixed paper paginates content independently of unused viewport height", async () => {
  const options = { viewport: { width: 300, height: 720 }, format: { width: 300, height: 100 } }
  for (const [content, n] of [
    ["<p>Hello</p>", 1],
    ['<div style="height:100px">One</div><div style="height:100px">Two</div>', 2],
    ['<div style="position:absolute;top:220px">At the bottom</div>', 3],
    ["", 1],
  ]) {
    const pdf = await renderPDF(html + content, options)
    equal(Number(info(pdf).match(/Pages:\s+(\d+)/)[1]), n)
  }
})

test("overflow clipping constrains clickable PDF annotations", async () => {
  const pdf = await renderPDF(
    html +
      `<div style="width:60px;height:40px;overflow:hidden;border-radius:5px">
      <a style="display:block;width:130px;margin-left:61px" href="https://example.org/hidden">Hidden</a>
      <a href="https://example.org/visible">Visible</a>
    </div>`,
    { viewport },
  )
  const urls = info(pdf, "-url")
  match(urls, /example.org\/visible/)
  doesNotMatch(urls, /example.org\/hidden/)
})
