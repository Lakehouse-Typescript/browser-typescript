import { spawn } from "node:child_process"
import { once } from "node:events"
import { pipeline } from "node:stream/promises"

// Send one frame at a time. The pipe applies backpressure when the encoder falls behind.
export async function video(page, file, seconds, fps = 24) {
  const { width, height } = page.viewport
  const encoder = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgba",
      "-video_size",
      `${width}x${height}`,
      "-framerate",
      String(fps),
      "-i",
      "-",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "17",
      "-movflags",
      "+faststart",
      file,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  )
  async function* frames() {
    for (let i = 0; i < seconds * fps; i++) {
      const { data } = page.captureFrame({ time: (i * 1000) / fps, renderer: "native" })
      yield Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    }
  }
  try {
    const [[status]] = await Promise.all([once(encoder, "close"), pipeline(frames(), encoder.stdin)])
    if (status !== 0) throw new Error(`FFmpeg exited with status ${status}`)
  } finally {
    if (encoder.exitCode === null) encoder.kill()
  }
}
