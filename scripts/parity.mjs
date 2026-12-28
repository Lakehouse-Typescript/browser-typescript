import { readFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { chromium, firefox, webkit } from "playwright"
import { Page } from "../dist/index.js"

const { values } = parseArgs({
  options: { chromium: { type: "boolean" }, "chromium-path": { type: "string" } },
})
const executablePath = values["chromium-path"]
const engines = values.chromium || executablePath ? [chromium] : [chromium, firefox, webkit]

const viewports = [
  { width: 368, height: 300 },
  { width: 800, height: 360 },
]
const cells = '<div id="one"></div><div id="two"></div><div id="three"></div>'
// Reproduce overlapping layers across more than one hit-index group. Keep the
// seed fixed so any failed coordinate can be replayed with the same markup.
function overlappingLayers() {
  let seed = 162345
  function random(limit) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed >>> 7) % limit
  }
  const pick = (...values) => values[random(values.length)]
  const level = () => pick("auto", "auto", -4, -2, -1, 0, 1, 2, 3, 5)
  const groups = Array.from({ length: 40 }, (_, i) => {
    const left = random(640),
      top = random(200)
    const outer = pick(
      "position:relative",
      "position:absolute",
      "position:absolute;isolation:isolate",
      "position:relative;z-index:0",
      "position:absolute;overflow:hidden",
      "position:absolute;opacity:.8",
      "position:relative;transform:translateX(6px)",
      "position:relative;overflow:hidden",
    )
    const inner = pick(
      "",
      "position:relative",
      "isolation:isolate",
      "position:relative;z-index:" + level(),
      "opacity:.5",
      "position:relative;overflow:hidden",
    )
    const tiles = Array.from(
      { length: 4 },
      (_, j) =>
        `<div id="tile${i}_${j}" style="left:${random(170) - 48}px;top:${random(80) - 24}px;z-index:${level()};
      width:${30 + random(90)}px;height:${20 + random(45)}px"></div>`,
    ).join("")
    return `<article id="layer${i}" style="${outer};left:${left}px;top:${top}px">
      <section id="inner${i}" style="${inner}">${tiles}</section></article>`
  })
  return {
    name: "seeded overlapping layers",
    html: groups.join(""),
    css: `main { height:280px; position:relative; isolation:isolate; overflow:hidden }
      article { width:130px; height:80px; margin-bottom:-80px; background:#bdcce0 }
      section { width:105px; height:64px; background:#53748a }
      div { position:absolute; background:#ee8d28 } div:nth-child(even) { background:#257861 }`,
    points: ({ width }) =>
      Array.from({ length: 5000 }, (_, i) => [
        Math.floor((((i % 100) + 0.5) * width) / 100),
        Math.floor(((Math.floor(i / 100) + 0.5) * 280) / 50),
      ]),
  }
}

const fixtures = [
  {
    name: "block sizing",
    css: `main { width: 75%; margin: 14px auto; padding: 12px; border: 4px solid #324967 }
      #one { width: 50%; height: 24px; padding: 8px }
      #two { box-sizing: border-box; width: 50%; height: 48px; border: 5px solid #256 }
      #three { max-width: 240px; height: 34px; margin-left: auto }`,
  },
  {
    name: "collapsed margins",
    css: `main { margin: 12px 20px 0 }
      div { height: 32px }
      #one { margin: 18px 0 24px } #two { margin: 16px 0 20px } #three { margin-top: -6px }`,
  },
  {
    name: "positioning",
    css: `main { position: relative; width: 300px; height: 140px; margin: 18px; border: 6px solid #285; padding: 4px }
      #one { position: absolute; inset: 12px 8px 30px 50%; z-index: 2 }
      #two { position: relative; left: 45px; top: 32px; width: 200px; height: 60px }
      #three { position: fixed; right: 18px; bottom: 14px; width: 64px; height: 40px }`,
  },
  {
    name: "flex growth",
    css: `main { display: flex; align-items: center; gap: 12px; margin: 12px; height: 96px }
      #one { width: 80px; height: 54px }
      #two { flex: 1; height: 65px } #three { flex: 2; height: 44px }`,
  },
  {
    name: "flex wrapping",
    css: `main { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px 20px; padding: 10px }
      div { width: 160px; height: 50px } #three { order: -1 }`,
  },
  {
    name: "flex shrink and clamping",
    css: `main { display: flex; align-items: flex-end; width: 312px; margin: 18px; gap: 8px }
      div { width: 160px; height: 80px }
      #one { min-width: 126px; height: 68px }
      #two { flex-shrink: 2; height: 44px }`,
  },
  {
    name: "grid tracks",
    css: `main { display: grid; margin: 16px; grid-template-columns: 76px 1fr 2fr; grid-template-rows: 80px 44px; gap: 10px }
      #one { grid-column: 1 / 3 } #three { grid-column: 2 / -1 }`,
  },
  {
    name: "auto-fit grid",
    css: `main { display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); gap: 12px; padding: 16px }
      div { height: 56px }`,
  },
  {
    name: "viewport units",
    css: `main { width: clamp(250px, 75vw, 450px); margin: 10vh auto; padding: 8px }
      #one { width: min(40vw, 260px); height: 10vh }
      #two { width: max(40%, 160px); height: 12vh }
      #three { width: calc(100% - 2rem); height: 2rem }`,
  },
  {
    name: "responsive cascade",
    css: `body { --space: 12px; --accent: #28395c }
      main { padding: var(--space); width: calc(100% - 2 * var(--space)) }
      div { width: calc(50% - var(--space)); height: 45px }
      main > div:nth-child(2) { background: var(--accent) !important }
      @media screen and (min-width: 600px) { body { --space: 24px; --accent: #50216a } #three { width: 75% } }`,
  },
  {
    name: "clipping and opacity",
    css: `main { height: 160px; width: 268px; margin: 24px; border: 5px solid #222; border-radius: 24px; overflow: hidden }
      #one { width: 140%; height: 50px; background: linear-gradient(90deg, #3b2b77 10%, #e0573d 75%) }
      #two { opacity: .5; height: 74px } #three { height: 80px }`,
  },
  {
    name: "overlapping pointer targets",
    points: [
      [-1, 10],
      [21, 21],
      [35, 55],
      [80, 64],
      [140, 64],
      [215, 64],
      [252, 64],
      [320, 250],
    ],
    css: `main { position: relative; margin: 20px; width: 220px; height: 120px; overflow: hidden; border-radius: 24px }
      div { position: absolute; top: 0; width: 160px; height: 96px }
      #one { left: 0; z-index: 3; pointer-events: none }
      #two { left: 30px; z-index: 2; opacity: 0 }
      #three { left: 0; transform: translateX(95px) }`,
  },
  {
    name: "negative layers and rounded overflow",
    points: [
      [20, 20],
      [45, 45],
      [85, 75],
      [130, 50],
      [195, 75],
      [240, 75],
      [290, 140],
    ],
    css: `main { position:relative; margin:20px; width:180px; height:110px; overflow:hidden; border-radius:24px }
      div { position:absolute; top:0; width:140px; height:100px }
      #one { left:0; z-index:-1 } #two { left:64px; z-index:-2 }
      #three { left:105px; width:100px; z-index:1 }`,
  },
  ...["auto", "0"].map((zIndex) => ({
    name: "nested layers with z-index " + zIndex,
    html: '<div id="one"><div id="two"></div></div><div id="three"></div>',
    css: `main { position:relative; margin:20px; width:270px; height:140px }
      #one { position:relative; z-index:${zIndex}; width:150px; height:100px; border:4px solid #235 }
      #two, #three { position:absolute; width:135px; height:80px }
      #two { left:50px; top:12px; z-index:7 } #three { left:105px; top:38px; z-index:2 }`,
  })),
  {
    name: "isolation and equal layers",
    html: '<div id="one"></div><section id="group"><div id="two"></div><div id="three"></div></section>',
    points: [
      [30, 25],
      [65, 35],
      [100, 60],
      [155, 60],
      [220, 100],
      [260, 150],
    ],
    css: `main { position:relative; margin:20px; width:270px; height:140px; isolation:isolate }
      section { position:relative; width:150px; height:120px }
      div { position:absolute; top:0; width:140px; height:100px }
      #one { left:0; z-index:1 } #two { left:45px; z-index:1 }
      #three { left:115px; z-index:-1 }`,
  },
  {
    name: "translated padding boxes",
    css: `main { margin:15px; width:300px; border:solid #333; border-width:2px 3px 4px 5px; padding:7px }
      div { height:36px; width:150px; padding:4px 12px; border:3px solid #200 }
      #one { box-sizing:border-box; transform:translate(20px, 4px) }
      #two { width:60%; border-left-width:7px } #three { width:40.75px; height:20.5px }`,
  },
  overlappingLayers(),
  {
    name: "wrapped text",
    text: true,
    paragraph: true,
    html: '<div id="one">A steady breeze moves across the water and turns the sails.</div><div id="two">Label</div>',
    css: `main { margin: 24px; width: 280px; font: 18px/24px "Liberation Sans", sans-serif }
      #one { color: #14263c; padding: 12px; background: #e8f2fa }
      #two { display: inline-block; letter-spacing: 1px; padding: 4px 12px; color: white; background: #2e4659 }`,
  },
  {
    name: "mixed flex text",
    text: true,
    html: 'Start <div id="one"></div> Middle <div id="two"></div> End',
    css: `main { margin: 16px; display: flex; align-items: center; gap: 10px; height: 72px;
      padding: 12px; font: 18px/24px "Liberation Sans", sans-serif }
      #one { width: 52px; height: 40px } #two { flex: 1; height: 24px }`,
  },
  {
    name: "table sizing",
    text: true,
    html: '<table id="table"><tr><td id="one">Blue</td><td id="two">Lake</td></tr><tr><td id="three">Garden</td><td id="four">Oak</td></tr></table>',
    css: `main { padding: 16px; font: 18px/24px "Liberation Sans", sans-serif }
      table { margin: 0 auto; border-spacing: 6px; background: #b6c1cb }
      td { padding: 8px 16px; color: white } #four { background: #225599 }`,
  },
]

const font = readFileSync(new URL("../fonts/LiberationSans-Regular.ttf", import.meta.url)).toString("base64")
const fontFace = `@font-face{font-family:"Liberation Sans";src:url(data:font/ttf;base64,${font}) format("truetype")}`

function html(fixture) {
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0 } main { background: #e5e9ee }
    #one { background: #cb582c } #two { background: #188b76 } #three { background: #293474 }
    ${fixture.css}
  </style><main id="root">${fixture.html ?? cells}</main>`
}

async function decode(bytes, { width, height }) {
  const image = await loadImage(bytes)
  if (image.width !== width || image.height !== height) throw new Error("Unexpected screenshot dimensions")
  const ctx = createCanvas(width, height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return ctx.getImageData(0, 0, width, height).data
}

// Score the union of painted pixels, so extra white space never dilutes a mismatch.
function difference(actual, reference) {
  let total = 0,
    changed = 0,
    count = 0
  for (let i = 0; i < actual.length; i += 4) {
    let max = 0,
      ink = false
    for (let j = i; j < i + 3; j++) {
      const delta = Math.abs(actual[j] - reference[j])
      total += delta
      max = Math.max(max, delta)
      if (actual[j] !== 255 || reference[j] !== 255) ink = true
    }
    if (max > 32) changed++
    if (ink) count++
  }
  if (!count) throw new Error("Expected a painted fixture")
  return { mean: total / (3 * count), fraction: changed / count }
}

// Isolate the dark glyphs in the paragraph so a missing line fails even if its
// surrounding background and border colors match perfectly.
function inkLines(pixels, viewport, rect) {
  const lines = []
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      if (pixels[4 * (y * viewport.width + x)] >= 128) continue
      let line = lines.at(-1)
      if (!line || y > line.bottom + 1) {
        line = { left: x, right: x, top: y, bottom: y }
        lines.push(line)
      }
      line.left = Math.min(line.left, x)
      line.right = Math.max(line.right, x)
      line.bottom = y
    }
  }
  return lines
}

const failures = []
let runs = 0,
  boxes = 0,
  metrics = 0,
  points = 0
for (const engine of engines) {
  const browser = await engine.launch({ executablePath })
  try {
    console.log(engine.name(), browser.version())
    for (const viewport of viewports) {
      const reference = await browser.newPage({ viewport, deviceScaleFactor: 1 })
      try {
        for (const fixture of fixtures) {
          const label = `${engine.name()} ${viewport.width}px ${fixture.name}`
          const page = new Page({ viewport })
          try {
            const source = html(fixture)
            await page.setContent(source)
            await reference.setContent(source)
            if (fixture.text) {
              await reference.addStyleTag({ content: fontFace })
              await reference.evaluate(async () => {
                await document.fonts.load('18px "Liberation Sans"')
                await document.fonts.ready
              })
            }
            const expected = await reference.locator("[id]").evaluateAll((nodes) =>
              nodes.map((el) => {
                const { x, y, width, height } = el.getBoundingClientRect()
                const { clientWidth, clientHeight, clientLeft, clientTop } = el
                return {
                  id: el.id,
                  rect: { x, y, width, height },
                  client: { clientWidth, clientHeight, clientLeft, clientTop },
                }
              }),
            )
            for (const { id, rect, client } of expected) {
              if (engine === chromium) {
                const element = page.query("#" + id)
                for (const [key, value] of Object.entries(client)) {
                  if (element[key] !== value)
                    failures.push(`${label} #${id} ${key} ${element[key]} vs ${value}`)
                  metrics++
                }
              }
              const actual = page.boundingBox("#" + id)
              boxes++
              for (const key of Object.keys(rect)) {
                // Layout engines use distinct subpixel grids and font hinting.
                const tolerance = fixture.text ? 1 : 0.07
                if (!actual || !(Math.abs(actual[key] - rect[key]) <= tolerance)) {
                  failures.push(`${label} #${id} ${key} ${actual?.[key]} vs ${rect[key]}`)
                }
              }
            }
            if (engine === chromium) {
              const samples =
                (typeof fixture.points === "function" ? fixture.points(viewport) : fixture.points) ??
                expected.map(({ rect }) => [
                  Math.floor(rect.x + rect.width / 2),
                  Math.floor(rect.y + rect.height / 2),
                ])
              const stacks = await reference.evaluate(
                (samples) =>
                  samples.map(([x, y]) => {
                    const top = document.elementFromPoint(x, y)
                    return {
                      target: top?.id || top?.localName,
                      stack: document.elementsFromPoint(x, y).map((el) => el.id || el.localName),
                    }
                  }),
                samples,
              )
              for (const [i, [x, y]] of samples.entries()) {
                const actual = page.hitTestAll(x, y).map((el) => el.id || el.localName)
                const top = page.hitTest(x, y)
                const target = top?.id || top?.localName
                if (target !== stacks[i].target)
                  failures.push(`${label} target at (${x}, ${y}) ${target} vs ${stacks[i].target}`)
                if (JSON.stringify(actual) !== JSON.stringify(stacks[i].stack))
                  failures.push(`${label} at (${x}, ${y}) ${actual} vs ${stacks[i].stack}`)
                points++
              }
            }
            const ours = await decode(page.screenshot(), viewport)
            const theirs = await decode(await reference.screenshot(), viewport)
            if (fixture.paragraph) {
              const bounds = expected.find((entry) => entry.id === "one").rect
              const actual = inkLines(ours, viewport, bounds)
              const wanted = inkLines(theirs, viewport, bounds)
              if (
                !wanted.length ||
                actual.length !== wanted.length ||
                wanted.some((line, i) =>
                  Object.keys(line).some((key) => Math.abs(line[key] - actual[i][key]) > 2),
                )
              ) {
                failures.push(`${label} glyph bounds ${JSON.stringify(actual)} vs ${JSON.stringify(wanted)}`)
              }
            }
            const { mean, fraction } = difference(ours, theirs)
            const result = `${label}: mean ${mean.toFixed(3)}, ${(100 * fraction).toFixed(2)}% over 32`
            console.log(result)
            // Hinting can shift glyph edges one device pixel between engines.
            const [maxMean, maxFraction] = fixture.paragraph
              ? [11, 0.125]
              : fixture.text
                ? [4, 0.05]
                : [1.5, 0.015]
            if (mean > maxMean || fraction > maxFraction) failures.push(result)
            runs++
          } finally {
            page.close()
          }
        }
      } finally {
        await reference.close()
      }
    }
  } finally {
    await browser.close()
  }
}
console.log(
  `${runs} screenshot, ${boxes} box, ${metrics} client metric and ${points} hit target/stack comparisons`,
)
if (failures.length) throw new Error(`${failures.length} differences\n${failures.slice(0, 25).join("\n")}`)
