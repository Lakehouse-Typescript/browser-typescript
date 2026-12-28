import { mkdir, writeFile } from "node:fs/promises"
import { Page } from "browser-typescript"

const renderer = process.argv.includes("--skia") ? "skia-typescript" : "native"
const page = new Page({ javaScript: true, renderer, viewport: { width: 720, height: 400 } })
try {
  await page.setContent(`<!doctype html>
    <title>Lake Silvaplana trail log</title>
    <style>
      body { margin: 0 48px; background: #f8f5e9; color: #123e3b; font: 18px/24px Arial }
      header, footer { display: flex; align-items: center; justify-content: space-between }
      header { padding: 28px 0 16px; border-bottom: 1px solid; font: bold 13px/20px monospace; letter-spacing: 1px }
      h1 { margin: 20px 0 4px; font: 52px/58px Georgia; letter-spacing: -2px }
      svg { display: block }
      #track { height: 8px; background: #ccd9ca; border-radius: 4px; overflow: hidden }
      #progress { width: 0; height: 100%; background: #db4d2c }
      #progress.started { width: var(--distance) }
      footer { margin-top: 22px }
      button { background: #123e3b; color: white; padding: 12px 24px; border: 0; border-radius: 32px; font: bold 15px/20px Arial }
    </style>
    <header><span>FIELD ATLAS</span><span>ENGADIN &nbsp; / &nbsp; TRAIL LOG</span></header>
    <h1>Lake Silvaplana</h1>
    <svg width="624" height="144" viewBox="0 0 624 144" role="img" aria-label="Alpine skyline">
      <circle cx="478" cy="58" r="36" fill="#f57243"/>
      <path fill="#93c3b6" d="M0 112 68 56 89 65 114 32 166 77 196 67 221 84 320 8 362 50 382 42 415 72 436 62 501 100 560 57 580 66 624 35V130H0Z"/>
      <path fill="#fffdf2" d="m264 51 56-43 42 42-25-13 4 15-22-24-11 16-2-9Z"/>
      <path fill="#377d77" d="M0 59 60 85 91 81 160 110 202 88 240 99 316 64 363 87 408 70 489 113 553 82 582 85 624 64V130H0Z"/>
      <path fill="#123e3b" d="M0 81 55 97 113 100 208 121 313 116 353 118 414 109 472 120 528 112 595 88 624 86V130H0Z"/>
    </svg>
    <div id="track"><div id="progress"></div></div>
    <footer><span>0 of 6 stops visited</span><button>Mark next stop</button></footer>
    <script>
      let stops = 0
      const bar = document.querySelector("#progress")
      document.querySelector("button").addEventListener("click", () => {
        stops = Math.min(6, stops + 1)
        bar.classList.add("started")
        bar.style.setProperty("--distance", (stops / 6 * 100) + "%")
        document.querySelector("footer span").textContent = stops + " of 6 stops visited"
      })
    </script>`)
  for (let i = 0; i < 3; i++) await page.click("button")
  if (page.scriptErrors.length) throw new Error(JSON.stringify(page.scriptErrors))
  const trace = page.inspect("#progress", { properties: ["width"] })
  const width = await page.evaluate("bar.getBoundingClientRect().width")
  if (width !== 312 || trace.layout.width?.used !== width) throw new Error("Expected a half-width bar")
  await mkdir("build", { recursive: true })
  const output = renderer === "native" ? "build/interactive.png" : "build/interactive-skia.png"
  await writeFile(output, page.screenshot())
  await writeFile("build/inspection.json", JSON.stringify(trace, null, 2) + "\n")
  console.log(page.text("footer span"), trace.cascade.width.winner.resolved, width + "px", output)
} finally {
  page.close()
}
