import assert from "node:assert/strict"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { chromium, firefox, webkit } from "playwright"
import { Page } from "../dist/index.js"

const viewport = { width: 480, height: 300 }
const times = [0, 250, 500, 750, 1000]
const ids = ["clip", "tile", "diamond", "swatch", "ramp"]
const source = `<!doctype html>
<style>
  body {margin:0; width:480px; height:300px; background:#f1f4f9}
  #clip {position:absolute; left:20px; top:20px; width:240px; height:112px;
    background:#d2e2e9; overflow:hidden; border-radius:12px;
    transform-origin:0 0; transform:translate(10px, 10px) scale(1.25)}
  #tile {position:absolute; left:0; top:24px; width:80px; height:60px; animation:travel 1s linear both}
  @keyframes travel {
    from {transform:translateX(-24px); background-color:#12475a}
    to {transform:translateX(188px); background-color:#00a389}
  }
  #diamond {position:absolute; left:28px; top:18px; width:24px; height:24px;
    transform:rotate(45deg); background:#f7b754}
  #swatch {position:absolute; left:380px; top:60px; width:68px; height:68px;
    transform:rotate(-15deg); background:#493575}
  #ramp {display:block; position:absolute; left:40px; top:200px; transform:translateX(12px)}
</style>
<body id="paper">
  <div id="clip"><div id="tile"><div id="diamond"></div></div></div>
  <div id="swatch"></div>
  <svg id="ramp" width="240" height="56" viewBox="0 0 240 56" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="wash"><stop offset="0%" stop-color="#104666"/><stop offset="100%" stop-color="#91dbbf"/></linearGradient></defs>
    <rect width="240" height="56" fill="url(#wash)"/>
  </svg>
</body>`

// All samples lie well away from anti-aliased edges. The diamond corner is
// inside its enclosing rectangle but outside the rotated painted square.
function points(time) {
  const x = Math.round(50 + (265 * time) / 1000)
  return {
    diamond: [x, 97],
    corner: [x + (x > 180 ? -16 : 16), 113],
    tile: [x, 68],
    leftClip: [18, 97],
    rightClip: [343, 97],
    panel: [185, 46],
    roundedCorner: [31, 31],
    solid: [414, 94],
    clear: [462, 185],
    gradientStart: [64, 228],
    gradientMiddle: [172, 228],
    gradientEnd: [279, 228],
  }
}

async function read(bytes, probes) {
  const { width, height } = viewport
  const image = await loadImage(bytes)
  assert.deepEqual([image.width, image.height], [width, height])
  const ctx = createCanvas(width, height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  const data = ctx.getImageData(0, 0, width, height).data
  return Object.fromEntries(
    Object.entries(probes).map(([label, [x, y]]) => {
      const offset = 4 * (y * width + x)
      return [label, Array.from(data.subarray(offset, offset + 4))]
    }),
  )
}

// The engine treats an inline SVG as a single replaced box. Normalize native
// shape hits to that outer element before comparing the page-level targets.
function targets(probes, hit) {
  return Object.fromEntries(
    Object.entries(probes).map(([key, [x, y]]) => {
      const found = hit(x, y)
      return [key, (found?.closest("svg") ?? found)?.id ?? null]
    }),
  )
}
const frames = new Map()
const page = new Page({ graphics: true, viewport })
try {
  await page.setContent(source)
  assert.equal(page.getAnimations().length, 1)
  for (const time of times) {
    page.seek(time)
    const probes = points(time)
    const boxes = Object.fromEntries(ids.map((id) => [id, page.boundingBox("#" + id)]))
    const hits = targets(probes, (x, y) => page.hitTest(x, y))
    const colors = {}
    for (const renderer of ["native", "skia-typescript"])
      colors[renderer] = await read(page.screenshot({ renderer }), probes)
    frames.set(time, { boxes, hits, colors })
  }
} finally {
  page.close()
}

const failures = []
let rectangles = 0,
  hits = 0,
  pixels = 0
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch()
  try {
    const reference = await browser.newPage({ viewport, deviceScaleFactor: 1 })
    await reference.setContent(source)
    await reference.evaluate(async () => {
      const [animation] = document.getAnimations()
      animation.pause()
      await animation.ready
    })
    for (const time of times) {
      const label = engine.name() + " " + time + "ms"
      const probes = points(time)
      const native = await reference.evaluate(
        ({ time, ids, probes }) => {
          const [animation] = document.getAnimations()
          animation.currentTime = time
          const boxes = {}
          for (const id of ids) {
            const { x, y, width, height } = document.getElementById(id).getBoundingClientRect()
            boxes[id] = { x, y, width, height }
          }
          const hits = {}
          for (const [key, [x, y]] of Object.entries(probes)) {
            const found = document.elementFromPoint(x, y)
            hits[key] = (found?.closest("svg") ?? found)?.id ?? null
          }
          return { boxes, hits }
        },
        { time, ids, probes },
      )
      const colors = await read(await reference.screenshot(), probes)
      const actual = frames.get(time)
      for (const id of ids) {
        rectangles++
        const a = actual.boxes[id],
          b = native.boxes[id]
        if (!a || Object.keys(b).some((k) => Math.abs(a[k] - b[k]) > 0.06))
          failures.push([label, id, "box", a, b])
      }
      for (const key in probes) {
        hits++
        if (actual.hits[key] !== native.hits[key])
          failures.push([label, key, "hit", actual.hits[key], native.hits[key]])
        for (const [renderer, samples] of Object.entries(actual.colors)) {
          pixels++
          const a = samples[key],
            b = colors[key]
          if (b.some((value, i) => Math.abs(a[i] - value) > 2)) failures.push([label, key, renderer, a, b])
        }
      }
    }
    console.log(engine.name(), browser.version(), times.length + " frames")
  } finally {
    await browser.close()
  }
}
if (failures.length) console.error(JSON.stringify(failures.slice(0, 20), null, 2))
assert.equal(failures.length, 0, "Graphics comparisons failed")
console.log(
  rectangles + " rectangles, " + hits + " hit tests and " + pixels + " interior RGBA samples passed",
)
