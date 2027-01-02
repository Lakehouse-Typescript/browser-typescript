import { strict as assert } from "node:assert"
import { Page, type AnimationHandle } from "browser-typescript"
import { Matrix, Scene } from "browser-typescript/compositor"
import { parseSVG } from "browser-typescript/svg"
import { Timeline } from "browser-typescript/web-animations"
import { Surface } from "browser-typescript/skia"

const art =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M0 0H32V32H0Z" fill="red"/></svg>'
const vector = parseSVG(art)
const surface = new Surface(32, 32)
surface.getCanvas().drawPicture(vector.toPicture())
assert.deepEqual(surface.encodeToBytes(), vector.toPNG())
const time = new Timeline<string>()
const move = time.animate("dot", { left: ["0px", "100px"] }, { duration: 1000, fill: "both" })
time.seek(500)
const x = parseFloat(move.sample().left)
assert.equal(x, 50)
const scene = new Scene([
  { id: "dot", rect: { x: 0, y: 0, width: 32, height: 32 }, transform: Matrix.translate(x, 0) },
])
assert.equal(scene.hitTest(60, 10)?.item.id, "dot")
const page = new Page({ graphics: true, viewport: { width: 160, height: 64 } })
try {
  await page.setContent("<style>body{margin:0}svg{display:block}</style>" + art)
  const animation: AnimationHandle = page.animate(
    "svg",
    { transform: ["translateX(0px)", "translateX(100px)"] },
    1000,
  )
  const png = page.screenshot({ time: 500, renderer: "skia-typescript" })
  assert.equal(animation.currentTime, 500)
  assert.deepEqual(page.boundingBox("svg"), scene.bounds())
  assert.equal(page.hitTest(60, 10)?.localName, "svg")
  assert.equal(Buffer.from(png).readUInt32BE(16), 160)
  assert.equal(
    Buffer.from(await page.pdf({ time: 500 }))
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  )
} finally {
  page.close()
}
