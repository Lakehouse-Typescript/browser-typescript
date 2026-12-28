import { fork } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const bundled = fileURLToPath(new URL("../test/wpt/", import.meta.url))
const worker = fileURLToPath(new URL("./wpt-worker.mjs", import.meta.url))
const usage = `Run trusted local Web Platform Tests offline.

node scripts/wpt.mjs [options] [WPT-relative HTML or XHTML paths...]

  --root DIR       Use a trusted local WPT checkout
  --extended       Include exploratory files and unsupported cases
  --jobs N         Concurrent test processes, 1 to 16 (default 2)
  --timeout MS     Wall time per file, including startup (default 15000)
  --artifacts DIR  Save mismatched screenshots in numbered subdirectories
  --list           List the selected files without running them
  --json           Print a machine-readable report
  --help           Show this help

With no paths, select the bundled manifest's tests. Any non-pass exits 1.
WPT scripts execute in a separate Node process with host privileges. Run only trusted tests.`

function positiveInteger(value, name, max) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error("Expected --" + name + " from 1 to " + max)
  return n
}

function runOne(job, timeout) {
  return new Promise((resolve) => {
    const child = fork(worker, [], { execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"] })
    let stderr = "",
      result
    const partial = []
    const timer = setTimeout(() => {
      result = { status: "TIMEOUT", message: `Process exceeded ${timeout} ms`, subtests: partial }
      child.kill("SIGKILL")
    }, timeout)
    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (text) => {
      stderr = (stderr + text).slice(-4096)
    })
    child.on("message", (message) => {
      if (message.partial) partial.push(message.partial)
      if (message.result && !result) result = message.result
    })
    child.on("error", (error) => {
      result ??= { status: "ERROR", message: error.message }
    })
    child.once("close", (code, signal) => {
      clearTimeout(timer)
      result ??= {
        status: "ERROR",
        message: stderr.trim() || "Worker exited without a report (" + (signal ?? code) + ")",
      }
      if (partial.length && !result.subtests) result.subtests = partial
      resolve({ path: job.path, ...result })
    })
    child.send(job)
  })
}

function format(result) {
  const { status, path, subtests = [], references = [] } = result
  const score = subtests.length
    ? ` (${subtests.filter((t) => t.status === "PASS").length}/${subtests.length} subtests)`
    : ""
  console.log(`[${status}] ${path}${score}`)
  if (result.message) console.log("  " + result.message)
  for (const t of subtests)
    if (t.status !== "PASS")
      console.log("  [" + t.status + "] " + t.name + (t.message ? " — " + t.message : ""))
  if (status !== "PASS")
    for (const ref of references)
      if (!ref.satisfied)
        console.log(
          `  Expected ${ref.relation} with ${ref.path} — ${ref.differentPixels} differing pixels, maximum channel delta ${ref.maxDifference}`,
        )
}

function totals(items) {
  const counts = { PASS: 0, FAIL: 0, TIMEOUT: 0, ERROR: 0, SKIP: 0 }
  for (const { status } of items) counts[status] = (counts[status] ?? 0) + 1
  return counts
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string" },
      extended: { type: "boolean" },
      artifacts: { type: "string" },
      jobs: { type: "string", default: "2" },
      timeout: { type: "string", default: "15000" },
      json: { type: "boolean" },
      list: { type: "boolean" },
      help: { type: "boolean" },
    },
  })
  if (values.help) return console.log(usage)
  const jobs = positiveInteger(values.jobs, "jobs", 16)
  const timeout = positiveInteger(values.timeout, "timeout", 2 ** 31 - 1)
  const root = realpathSync(values.root ?? bundled)
  const manifest =
    values.root && positionals.length
      ? null
      : JSON.parse(readFileSync(join(bundled, "manifest.json"), "utf8"))
  if (!values.root)
    for (const [path, expected] of Object.entries(manifest.sha256)) {
      const digest = createHash("sha256")
        .update(readFileSync(join(root, path)))
        .digest("hex")
      if (digest !== expected) throw new Error("Bundled upstream file changed: " + path)
    }
  if (positionals.length && values.extended) throw new Error("Select --extended or individual files")
  const paths = positionals.length
    ? positionals
    : values.extended
      ? [...manifest.tests, ...manifest.extended]
      : manifest.tests
  if (!paths.length) throw new Error("Select at least one test")
  for (const path of paths)
    if (!path || /^(?:[a-z]+:|\/\/)|\\/i.test(path) || path.split("/").includes(".."))
      throw new Error("Expected a WPT-relative test path: " + path)
  if (values.list) return console.log(values.json ? JSON.stringify(paths) : paths.join("\n"))
  let next = 0
  const results = new Array(paths.length)
  async function runNext() {
    while (next < paths.length) {
      const index = next++
      const artifacts = values.artifacts ? resolve(values.artifacts, String(index + 1)) : undefined
      const result = await runOne({ root, path: paths[index], artifacts }, timeout)
      results[index] = result
      if (!values.json) format(result)
    }
  }
  await Promise.all(Array.from({ length: Math.min(paths.length, jobs) }, runNext))
  const summary = { files: totals(results), subtests: totals(results.flatMap((r) => r.subtests ?? [])) }
  if (values.json) {
    console.log(
      JSON.stringify(
        {
          revision: values.root ? null : manifest.revision,
          viewport: { width: 800, height: 600 },
          summary,
          results,
        },
        null,
        2,
      ),
    )
  } else {
    for (const [label, counts] of Object.entries(summary)) {
      console.log(
        label +
          "  " +
          Object.entries(counts)
            .map(([status, count]) => count + " " + status)
            .join(", "),
      )
    }
  }
  if (summary.files.PASS !== paths.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 2
})
