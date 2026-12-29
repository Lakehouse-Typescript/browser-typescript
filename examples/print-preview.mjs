import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Page } from "browser-typescript"

// One fixed run of the column comparison in css-fragmentation-typescript.
// Each column height covers 21 paragraph lengths and 25 pairs of line minima.
const changed = [25, 36, 35, 29, 20, 7, 1]
const total = changed.reduce((a, b) => a + b)
const cases = changed.length * 21 * 25
const points = changed.map((n, i) => ({ x: 44 + i * 100, y: 230 - 5 * n, n }))
const chart = `<svg width="688" height="252" viewBox="0 0 688 252">
  <defs color="#14786e">
    <linearGradient id="trend" gradientUnits="userSpaceOnUse" x1="44" y1="0" x2="644" y2="0">
      <stop stop-color="currentColor"/><stop offset="1" stop-color="#ca4627"/>
    </linearGradient>
  </defs>
  ${[30, 80, 130, 180, 230].map((y) => `<path d="M0 ${y}H688" stroke="#d7dace"/>`).join("")}
  <path d="M${points.map((p) => p.x + " " + p.y).join(" L")}" fill="none" stroke="url(#trend)" stroke-width="6"/>
  ${points.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="7" fill="#163b3b" stroke="#faf9f1" stroke-width="2"/>`).join("")}
</svg>`

function sheet(id, number, label, target, link, content) {
  return `<section id="${id}">
    <header><div class="brand">Layout notes</div><div class="small">${label}</div></header>
    ${content}
    <footer><a href="#${target}">${link}</a><div class="small">0${number} / 03</div></footer>
  </section>`
}

function diagram(rows, color) {
  return `<div class="diagram">${rows
    .map(
      (n, i) =>
        `<div class="column">
      ${[0, 1, 2, 3].map((j) => `<div class="line" style="background:${j < n ? color : "#365854"}"></div>`).join("")}
      <div class="legend">Column ${i + 1} · ${n} ${n === 1 ? "line" : "lines"}</div>
    </div>`,
    )
    .join("")}</div>`
}

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Where the lines land</title>
<style>
@font-face{font-family:Display;src:url("./space-grotesk-latin-700-normal.woff") format("woff");font-weight:700}
*{box-sizing:border-box}
body,h1,h2,p{margin:0}
body{font:19px/28px Arial;color:#163b3b;background:#faf9f1}
section{position:relative;width:800px;height:1000px;padding:40px 56px 0}
section+section{break-before:page}
header,footer,.stats,.diagram,.row{display:flex;align-items:center;justify-content:space-between}
header{height:48px;padding-bottom:18px;border-bottom:2px solid #163b3b}
.brand{font:700 23px/28px Display,Arial;letter-spacing:-.6px}
.small{font:bold 12px/18px Arial;letter-spacing:1.6px}
h1{font:700 60px/72px Display,Arial;letter-spacing:-2.8px;margin-top:42px}
h2{font:700 28px/34px Display,Arial;letter-spacing:-.7px}
p{max-width:654px}
.intro{margin-top:16px;font:23px/32px Georgia}
.stats{margin-top:36px;padding-bottom:28px;border-bottom:1px solid #aabbb2}
.metric{font:700 52px/60px Display,Arial;letter-spacing:-2px}
.green{color:#14786e}.rust{color:#b43b21}
.label{font:16px/24px Arial}
.chart{position:relative;margin-top:21px;height:284px}
svg{display:block}
.tick,.value{position:absolute;width:50px;text-align:center;font:700 17px/20px Display,Arial}
.tick{top:248px;color:#466561}
.value{width:30px;background:#faf9f1}
footer{position:absolute;left:56px;right:56px;bottom:34px;border-top:1px solid #8da39b;padding-top:15px}
a{color:#0e6961;font:bold 16px/22px Arial}
#lines{color:#faf9f1;background:#143c39}
#lines header{border-color:#8fac9e}
#lines a{color:#a0e6d2}
.diagram{margin:16px 0 32px}
.column{width:208px}
.line{height:15px;margin-bottom:8px}
.legend{font:15px/22px Arial;margin-top:14px}
.rule{border-top:1px solid #8fac9e;padding-top:19px}
.row{height:52px;border-bottom:1px solid #bdc7bc}
.row b{font:700 21px/28px Display,Arial}
.summary{margin-top:30px;padding:25px 28px;background:#e0eee5}
.summary p{margin-top:10px}
#mark{height:20px;width:20px;background:#14786e;transform:rotate(calc(1turn / 8));filter:drop-shadow(3px 3px 1px hsl(210 100 50 / 35%))}
@keyframes progress{from{width:0px}to{width:688px}}
#progress{height:6px;background:#14786e;animation:progress 1s linear(0% 25% 0,75% 100% 1) both}
</style><body>
${sheet(
  "overview",
  1,
  "01   /   COMPARISON",
  "method",
  "See the comparison method",
  `
<h1>Where the lines land</h1>
<p class="intro">Two layouts can use the same number of columns and still divide a paragraph differently. We checked each split against Chromium.</p>
<div class="stats">
  <div><div class="metric">${cases.toLocaleString("en-US")}</div><div class="label">Layouts compared</div></div>
  <div><div class="metric rust">${total}</div><div class="label">Layouts corrected</div></div>
  <div><div class="metric green">100%</div><div class="label">Match on this set</div></div>
</div>
<h2 style="margin-top:34px">Which layouts changed?</h2>
<p class="label">Corrected layouts by column capacity, in lines</p>
<div class="chart">${chart}
  ${points
    .map(
      ({ x, y, n }, i) => `<div class="value" style="left:${x - 15}px;top:${y - 32}px">${n}</div>
    <div class="tick" style="left:${x - 25}px">${i + 2}</div>`,
    )
    .join("")}
</div>
<p style="margin-top:12px">Columns that fit three or four lines account for 71 of the 153 changes. Each height was tested with 525 paragraphs.</p>`,
)}
${sheet(
  "lines",
  2,
  "02   /   WORKED EXAMPLE",
  "overview",
  "Back to the comparison",
  `
<h1>Nine lines, three columns</h1>
<p class="intro">Each column holds four lines. The paragraph asks for at least two lines before a break and four at the end.</p>
<h2 style="margin-top:46px;color:#ffad87">Original · 4 + 4 + 1</h2>
${diagram([4, 4, 1], "#ffad87")}
<h2 style="color:#98e1c7">Revised · 4 + 2 + 3</h2>
${diagram([4, 2, 3], "#98e1c7")}
<p class="rule">After the first four lines, five remain. Keeping two in the middle column leaves three together at the end. Chromium makes the same choice.</p>`,
)}
${sheet(
  "method",
  3,
  "03   /   METHOD",
  "overview",
  "Back to the comparison",
  `
<h1>How we checked</h1>
<p class="intro">We set the same paragraph in two columns, let extra lines flow into additional columns, then counted the lines in each one.</p>
<div style="margin-top:36px">${[
    ["Paragraph length", "2 to 22 lines"],
    ["Column capacity", "2 to 8 lines"],
    ["Lines before a break", "1 to 5"],
    ["Lines after a break", "1 to 5"],
    ["Column width", "200 px"],
    ["Line height", "20 px"],
  ]
    .map(([key, value]) => `<div class="row"><div>${key}</div><b>${value}</b></div>`)
    .join("")}</div>
<div class="summary">
  <div class="stats" style="margin:0;border:0;padding:0"><h2>3,675 matching layouts</h2><div id="mark"></div></div>
  <p>We compared the number of lines in every column, in reading order. The counts matched for all 21 lengths, seven heights and 25 pairs of line settings.</p>
</div>
<div id="progress"></div>
<p style="margin-top:20px"><a href="https://github.com/Lakehouse-Typescript/css-fragmentation-typescript">Explore the column planner</a></p>`,
)}
</body></html>`

const base = new URL("./examples/", import.meta.resolve("browser-typescript/package.json"))
const output = process.argv[2] ?? "build/print-preview"
const page = new Page({
  viewport: { width: 800, height: 1000 },
  graphics: true,
  advancedRendering: true,
  textLayout: "text-layout-typescript",
  fileRoot: fileURLToPath(base),
})
try {
  await page.setContent(html, { url: new URL("layout.html", base) })
  await page.document.fonts.ready
  assert.deepEqual(page.errors, [])
  const paper = { format: { width: 600, height: 750 }, time: 1000 }
  const selection = { ...paper, pageRanges: "1,3" }
  await mkdir(output, { recursive: true })
  const numbers = []
  for (const sheet of page.printPreview({ ...paper, renderer: "skia-typescript" })) {
    numbers.push(sheet.pageNumber)
    assert.equal(sheet.pageCount, 3)
    await writeFile(join(output, "sheet-" + sheet.pageNumber + ".png"), sheet.png)
  }
  assert.deepEqual(numbers, [1, 2, 3])
  await writeFile(join(output, "layout.pdf"), await page.pdf(paper))
  await writeFile(join(output, "highlights.pdf"), await page.pdf(selection))
  assert.deepEqual(page.errors, [])
  console.log("Saved three previews, the full PDF and a two-sheet extract in " + output)
} finally {
  page.close()
}
