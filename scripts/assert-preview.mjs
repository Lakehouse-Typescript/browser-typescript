import assert from "node:assert/strict"
import { createCanvas, loadImage } from "@napi-rs/canvas"

// Different PNG filters and compressors can encode the very same picture.
// Keep the comparison exact and avoid building huge assertion diffs for images.
export async function assertPreview(actual, expected, name) {
  if (Buffer.from(actual).equals(expected)) return
  const [current, reference] = await Promise.all([loadImage(actual), loadImage(expected)])
  const { width, height } = reference
  assert.deepEqual([current.width, current.height], [width, height], name + " dimensions")
  function pixels(image) {
    const context = createCanvas(width, height).getContext("2d")
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, width, height).data
  }
  const a = pixels(current),
    b = pixels(reference)
  const index = a.findIndex((byte, i) => byte !== b[i])
  if (index !== -1) {
    const pixel = Math.floor(index / 4)
    assert.fail(
      name +
        " differs at (" +
        (pixel % width) +
        ", " +
        Math.floor(pixel / width) +
        "), " +
        "RGBA"[index % 4] +
        " was " +
        a[index] +
        ", expected " +
        b[index],
    )
  }
}
