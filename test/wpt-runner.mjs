// Opt in with node --test test/wpt-runner.mjs after building the library.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const execute = promisify(execFile)
const runner = fileURLToPath(new URL("../scripts/wpt.mjs", import.meta.url))
const harness =
  '<script src="/resources/testharness.js"></script><script src="/resources/testharnessreport.js"></script>'

function fixtures(t, cases) {
  const root = mkdtempSync(join(tmpdir(), "browser-wpt-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync(new URL("./wpt/resources/", import.meta.url), join(root, "resources"), { recursive: true })
  for (const [file, html] of Object.entries(cases)) writeFileSync(join(root, file), html)
  return root
}

async function run(args, expectedExit) {
  const result = await execute(process.execPath, [runner, "--json", ...args], { timeout: 90_000 }).catch(
    (error) => error,
  )
  assert.equal(result.code ?? 0, expectedExit, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

test("bundled manifest verifies upstream files and lists the independent exploratory selection", async () => {
  const smoke = await run(["--list"], 0)
  const extended = await run(["--extended", "--list"], 0)
  assert.ok(smoke.includes("dom/nodes/MutationObserver-takeRecords.html"))
  assert.ok(smoke.includes("css/css-grid/grid-model/grid-display-grid-001.html"))
  assert.ok(smoke.includes("css/cssom-view/GetBoundingRect.html"))
  assert.ok(extended.includes("css/CSS2/box-display/display-003.xht"))
  assert.ok(extended.length > smoke.length)
  assert.equal(new Set(extended).size, extended.length)
  assert.deepEqual(extended.slice(0, smoke.length), smoke)
})

test("the real harness reports promises, assertions, uncaught exceptions and missing resources", async (t) => {
  const root = fixtures(t, {
    "mixed.html":
      harness +
      `<script>
      promise_test(async () => { await Promise.resolve(); assert_equals(innerWidth, 800) }, "viewport");
      test(() => assert_equals(1, 2), "broken");
    </script>`,
    "single.html":
      harness + '<script>setup({single_test:true}); assert_true(false, "single failure")</script>',
    "throws.html": harness + '<script>throw new Error("unhandled failure")</script>',
    "missing.html": harness + '<script src="not-there.js"></script>',
    "external.html": harness + '<script src="https://external.invalid/test.js"></script>',
    "module.html": harness + '<script type="module">test(() => {})</script>',
    "optional.html":
      harness + '<script>test(() => assert_implements_optional(false, "optional API"), "optional")</script>',
  })
  const { results, summary } = await run(
    [
      "--root",
      root,
      "mixed.html",
      "single.html",
      "throws.html",
      "missing.html",
      "external.html",
      "module.html",
      "optional.html",
    ],
    1,
  )
  assert.deepEqual(
    results.map((r) => r.status),
    ["FAIL", "FAIL", "ERROR", "ERROR", "SKIP", "SKIP", "SKIP"],
  )
  assert.equal(results[0].harness, "OK")
  assert.equal(results[0].subtests.find((t) => t.name === "viewport").status, "PASS")
  assert.match(results[0].subtests.find((t) => t.name === "broken").message, /expected 2 but got 1/)
  assert.match(results[1].subtests[0].message, /single failure/)
  assert.match(results[2].message, /unhandled failure/)
  assert.match(results[3].message, /not-there.js/)
  assert.match(results[4].message, /External resource/)
  assert.equal(summary.subtests.PRECONDITION_FAILED, 1)
})

test("reference alternatives, mismatch constraints and saved pixels agree", async (t) => {
  const box = (color) => `<div style="width:10px;height:10px;background:${color}"></div>`
  const root = fixtures(t, {
    "red.html": box("red"),
    "green.html": box("green"),
    "match.html":
      "<link rel=match href=red.html><link rel=match href=/green.html><link rel=mismatch href=red.html>" +
      box("green"),
    "fail.html": "<link rel=match href=green.html><link rel=mismatch href=red.html>" + box("red"),
    "wait.html": "<html class=reftest-wait><link rel=match href=red.html>",
    "missing-font.html": "<link rel=stylesheet href=/fonts/ahem.css><link rel=match href=red.html>",
    "dynamic.html":
      "<link rel=match href=green.html>" +
      box("red") +
      `<script>document.querySelector("div").style.background = "green"</script>`,
    "exception.html":
      "<link rel=match href=red.html>" + box("red") + `<script>throw new Error("rendering error")</script>`,
  })
  const artifacts = join(root, "output")
  const { results } = await run(
    [
      "--root",
      root,
      "--artifacts",
      artifacts,
      "match.html",
      "fail.html",
      "wait.html",
      "dynamic.html",
      "exception.html",
      "missing-font.html",
    ],
    1,
  )
  assert.deepEqual(
    results.map((r) => r.status),
    ["PASS", "FAIL", "SKIP", "PASS", "ERROR", "SKIP"],
  )
  assert.deepEqual(
    results[0].references.map((r) => r.satisfied),
    [false, true, true],
  )
  assert.deepEqual(
    results[1].references.map((r) => r.differentPixels),
    [100, 0],
  )
  assert.equal(results[1].references[0].maxDifference, 255)
  assert.match(results[4].message, /rendering error/)
  assert.match(results[5].message, /Ahem\.ttf/)
  for (const file of ["test.png", "reference-1.png", "reference-2.png"])
    assert.ok(existsSync(join(artifacts, "2", file)))
})

test("a file deadline preserves completed subtests and terminates the worker", async (t) => {
  const root = fixtures(t, {
    "pending.html":
      harness +
      '<script>setup({explicit_done:true,explicit_timeout:true}); test(() => {}, "complete")</script>',
  })
  const { results } = await run(["--root", root, "--timeout", "6000", "pending.html"], 1)
  assert.equal(results[0].status, "TIMEOUT")
  assert.equal(results[0].subtests[0].name, "complete")
  assert.match(results[0].message, /6000 ms/)
})
