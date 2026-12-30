import { Page } from "../dist/index.js"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

const { values } = parseArgs({
  options: { compare: { type: "string" }, samples: { type: "string", default: "5" } },
})
const samples = Number(values.samples)
if (!Number.isSafeInteger(samples) || samples < 1) throw new Error("Expected a positive number of samples")
const viewport = { width: 900, height: 580 }
const guide = await readFile(new URL("../examples/guide.html", import.meta.url), "utf8")
const list =
  "<style>body{margin:0;font:16px/20px Arial}article{padding:2px 8px}b{color:teal}</style>" +
  Array.from(
    { length: 1500 },
    (_, i) => "<article>Walk " + i + " <b>Lake trail</b> in spring</article>",
  ).join("")
const classList =
  "<!doctype html><style>body{margin:0;font:16px/20px Arial}" +
  Array.from({ length: 500 }, (_, i) => ".indent-" + i + "{margin-left:" + i + "px}").join("") +
  "</style>" +
  Array.from(
    { length: 3000 },
    (_, i) => '<div class="row indent-' + (i % 100) + '">Trail ' + i + "</div>",
  ).join("")

async function* workloads(Page) {
  async function pageWith(html) {
    const page = new Page({ viewport })
    await page.setContent(html)
    return page
  }
  function fresh(html, read) {
    return async () => {
      const page = await pageWith(html)
      try {
        return read(page)
      } finally {
        page.close()
      }
    }
  }
  yield [
    "Fresh page + small layout",
    fresh("<h1>Reading list</h1><p>Lake trail</p>", (page) => page.boundingBox("p")),
  ]
  yield ["Fresh guide + PNG", fresh(guide, (page) => page.screenshot())]
  yield ["Fresh 1,500-row layout", fresh(list, (page) => page.documentSize)]
  const page = await pageWith(list)
  try {
    const rows = page.queryAll("article")
    void page.documentSize
    yield [
      "Resize + reflow",
      (i) => {
        page.resize({ width: i % 2 ? 900 : 490, height: 580 })
        return page.boundingBox(rows.at(-1))
      },
    ]
    page.resize(viewport)
    yield [
      "Scroll + viewport PNG",
      (i) => {
        page.scrollTo(0, (i * 7211) % 35000)
        return page.screenshot()
      },
    ]
    page.scrollTo(0, 0)
    yield [
      "100 pointer hits",
      () => Array.from({ length: 100 }, (_, i) => page.hitTest(30 + (i % 80), (i * 29) % 580)?.textContent),
    ]
    yield [
      "500 row text reads",
      (i) => Array.from({ length: 500 }, (_, j) => page.text(rows[(i + j * 3) % rows.length])),
    ]
    yield ["Find in 1,500 rows", () => page.find("Lake trail").map((m) => [m.x, m.y, m.width, m.height])]
  } finally {
    page.close()
  }

  const form = await pageWith("<form>" + '<input type="checkbox">'.repeat(500) + "</form>")
  try {
    const boxes = form.queryAll("input")
    void form.documentSize
    yield ["500 form box reads", () => boxes.map((box) => form.boundingBox(box))]
  } finally {
    form.close()
  }

  const line = await pageWith('<p style="white-space:nowrap">' + "tag ".repeat(400) + "</p>")
  try {
    void line.documentSize
    yield ["400 matches on one line", () => line.find("tag").map((m) => [m.x, m.y, m.width, m.height])]
  } finally {
    line.close()
  }

  const styled = await pageWith(classList)
  try {
    const rows = styled.queryAll(".row")
    void styled.documentSize
    yield [
      "Edit class with 500 rules",
      (i) => {
        rows[0].className = "row indent-" + (100 + (i % 400))
        return [styled.boundingBox(rows[0]), styled.boundingBox(rows.at(-1)), styled.documentSize]
      },
    ]
  } finally {
    styled.close()
  }

  const scoped = await pageWith(
    "<!doctype html><style>" +
      Array.from(
        { length: 100 },
        (_, i) => `.feed > .row.indent-${i}{margin-left:${i}px}.theme-${i} .label{padding-left:${i}px}`,
      ).join("") +
      '</style><section class="feed">' +
      Array.from(
        { length: 1000 },
        (_, i) => `<div class="row indent-${i % 100}"><span class="label">Trail ${i}</span></div>`,
      ).join("") +
      "</section>",
  )
  try {
    const feed = scoped.query("section")
    const rows = scoped.queryAll(".row")
    const last = rows.at(-1).firstElementChild
    yield [
      "Edit 200 scoped class rules",
      (i) => {
        feed.className = "feed theme-" + (i % 100)
        rows[0].className = "row indent-" + ((i + 1) % 100)
        return [scoped.boundingBox(rows[0]), scoped.boundingBox(last), scoped.documentSize]
      },
    ]
  } finally {
    scoped.close()
  }

  const bullets = await pageWith(
    "<!doctype html><style>section{padding-left:32px}div{display:list-item}</style><section>" +
      "<div>Lake trail</div>".repeat(600) +
      "</section>",
  )
  try {
    const last = bullets.query("div:last-child")
    yield [
      "Resize 600 CSS list items",
      (i) => {
        bullets.resize({ width: i % 2 ? 900 : 490, height: 580 })
        return [bullets.documentSize, bullets.boundingBox(last), bullets.text(last)]
      },
    ]
  } finally {
    bullets.close()
  }
}

function median(times) {
  times.sort((a, b) => a - b)
  const mid = Math.floor(times.length / 2)
  return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2
}

async function bench(name, work, previous) {
  const runs = [work]
  if (previous) runs.unshift(previous)
  const trials = runs.map((run) => ({ run, times: [], cpu: [], digest: createHash("sha256") }))
  const reversed = trials.toReversed()
  for (let i = 0; i <= samples; i++) {
    // Alternate the first build to limit the effect of changing machine load.
    for (const trial of i % 2 ? reversed : trials) {
      const usage = process.cpuUsage()
      const start = performance.now()
      const result = await trial.run(i)
      const time = performance.now() - start
      const { user, system } = process.cpuUsage(usage)
      if (i) {
        trial.times.push(time)
        trial.cpu.push((user + system) / 1000)
      }
      trial.digest.update(result instanceof Uint8Array ? result : JSON.stringify(result))
    }
  }
  const digests = trials.map((trial) => trial.digest.digest("hex"))
  if (digests[0] !== digests.at(-1)) throw new Error("Different results for " + name)
  const wall = trials.map((t) => median(t.times))
  const cpu = trials.map((t) => median(t.cpu))
  const ms = (n) => n.toFixed(3).padStart(10)
  const columns = previous
    ? [ms(wall[0]), ms(wall[1]), (wall[0] / wall[1]).toFixed(2).padStart(8) + "×"]
    : [ms(wall[0]), ms(cpu[0])]
  console.log(name.padEnd(30), ...columns, " ", digests[0].slice(0, 16))
}

const reference = values.compare && workloads((await import(pathToFileURL(values.compare).href)).Page)
console.log("Node", process.version, "· median of", samples, "samples")
console.log(
  "Workload".padEnd(30),
  reference ? " Before ms   After ms   Speedup" : "   Wall ms     CPU ms",
  "  Output digest",
)
try {
  for await (const [name, work] of workloads(Page)) {
    const prior = reference && (await reference.next()).value
    if (prior && prior[0] !== name) throw new Error("Unexpected workload " + prior[0])
    await bench(name, work, prior?.[1])
  }
} finally {
  if (reference) await reference.return()
}
