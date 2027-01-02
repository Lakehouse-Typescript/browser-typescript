import assert from "node:assert/strict"
import { decode } from "fast-png"

// Measure capture alone. Compare decoded pixels outside the timed section.
export function compare(page) {
  const samples = { png: [], rgba: [] }
  for (let i = 0; i < 16; i++) {
    const time = ((i + 1) * 5000) / 17
    let png, frame
    for (const mode of i % 2 ? ["png", "rgba"] : ["rgba", "png"]) {
      // Start both captures with a dirty layout, regardless of which runs first.
      page.seek(0)
      const start = performance.now()
      if (mode === "png") png = page.screenshot({ time })
      else frame = page.captureFrame({ time })
      const elapsed = performance.now() - start
      if (i >= 2) samples[mode].push(elapsed)
    }
    const pixels = decode(png)
    assert.equal(pixels.width, frame.width)
    assert.equal(pixels.height, frame.height)
    assert.ok(
      Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength).equals(pixels.data),
      `Pixel mismatch at ${time} ms`,
    )
  }
  for (const [mode, times] of Object.entries(samples)) {
    times.sort((a, b) => a - b)
    const mid = times.length / 2
    const median = (times[mid - 1] + times[mid]) / 2
    console.log(`${mode} median capture over ${times.length} frames: ${median.toFixed(1)} ms`)
  }
  console.log("Matched all 16 frames byte for byte after PNG decoding.")
}
