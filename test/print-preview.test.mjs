import assert from "node:assert/strict"
import { test } from "node:test"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { Page } from "browser-typescript"

const viewport = { width: 240, height: 120 }
const format = { width: 204, height: 84 }
const options = { format, margin: 12 }
const white = [255, 255, 255, 255]

async function open(t) {
  const page = new Page({ viewport })
  t.after(() => page.close())
  await page.setContent(`<!doctype html>
    <style>
      body { margin:0 }
      div { height:80px; background:green }
      @media print { #first { background:red } #last { background:blue } }
    </style>
    <div id="first"></div><div></div><div id="last"></div>`)
  return page
}

async function inspect(bytes) {
  const image = await loadImage(bytes)
  const { width, height } = image
  const ctx = createCanvas(width, height).getContext("2d")
  ctx.drawImage(image, 0, 0)
  return { width, height, pixel: (x, y) => [...ctx.getImageData(x, y, 1, 1).data] }
}

test("print previews sample print styles with paper margins and preserve screen state", async (t) => {
  const page = await open(t)
  page.scrollTo(0, 60)
  const before = page.screenshot()
  const sheets = page.printPreview({ ...options, pageRanges: "3, 1-1, 1, 8-", scale: 1.5 })
  assert.equal(sheets[Symbol.iterator](), sheets)
  for (const [number, color] of [
    [1, [255, 0, 0, 255]],
    [3, [0, 0, 255, 255]],
  ]) {
    const { pageNumber, pageCount, png } = sheets.next().value
    assert.equal(pageNumber, number)
    assert.equal(pageCount, 3)
    const { width, height, pixel } = await inspect(png)
    assert.deepEqual([width, height], [408, 168])
    assert.deepEqual(pixel(23, 60), white)
    assert.deepEqual(pixel(24, 60), color)
    assert.deepEqual(pixel(60, 143), color)
    assert.deepEqual(pixel(60, 144), white)
  }
  assert(sheets.next().done)
  assert.deepEqual(page.screenshot(), before)
  const [screen] = page.printPreview({ ...options, media: "screen", pageRanges: "3" })
  assert.deepEqual((await inspect(screen.png)).pixel(25, 25), [0, 128, 0, 255])
})

test("selection is one-based, unique, clipped and ordered by original sheet", async (t) => {
  const page = await open(t)
  for (const [pageRanges, expected] of [
    ["", [1, 2, 3]],
    ["  -2 , 2-3", [1, 2, 3]],
    ["2-", [2, 3]],
    ["3,1,3-100", [1, 3]],
  ]) {
    const pages = page.printPreview({ ...options, pageRanges })
    assert.deepEqual(
      Array.from(pages, (p) => p.pageNumber),
      expected,
    )
  }
  for (const pageRanges of ["0", "-0", "2-1", "1,,2", "999-", "1e2", "1.5", "-", "x", "9007199254740992"]) {
    assert.throws(() => page.printPreview({ ...options, pageRanges }), RangeError, pageRanges)
  }
  assert.throws(() => page.printPreview({ pageRanges: [1] }), TypeError)
  for (const scale of [0, NaN, Infinity, -1]) assert.throws(() => page.printPreview({ scale }), RangeError)
  const [document] = page.printPreview()
  assert.equal(document.pageCount, 1)
  assert.equal((await inspect(document.png)).height, 240)
})

test("selecting an early page retains its original forced break and white remainder", async (t) => {
  const page = await open(t)
  await page.setContent(`<style>body{margin:0}</style>
    <div style="height:30px;background:red"></div>
    <div style="break-before:page;height:40px;background:blue"></div>`)
  const [first] = page.printPreview({ ...options, pageRanges: "1" })
  assert.equal(first.pageCount, 2)
  const { pixel } = await inspect(first.png)
  assert.deepEqual(pixel(26, 42), [255, 0, 0, 255])
  assert.deepEqual(pixel(26, 52), white)
})
