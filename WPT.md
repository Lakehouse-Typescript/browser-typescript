# Web Platform Tests

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Features](FEATURES.md) · [Guide](GUIDE.md)

Run a small, reproducible set of [Web Platform Tests](https://web-platform-tests.org/) from the checkout. The tests, reference pages, scripts, Ahem font and license in [test/wpt](test/wpt/) come directly from [upstream revision 61c600e](https://github.com/web-platform-tests/wpt/tree/61c600e7c9397b4b131ca7b569105c50eb7f16aa). The [local manifest](test/wpt/manifest.json) lists both selections and the SHA-256 digest of each upstream file. The runner verifies the bundled files before each run.

```sh
npm ci
npm run test:wpt
```

## Selections

The default smoke run covers CSS cascade layers, inline priority, display, flex sizing, block and inline grids, relative positioning, intrinsic sizes, CSS calculations, translations, DOM geometry, hit testing, tree mutations and form state. The extended run includes two more files with additional environment requirements. These are targeted regression checks. Their counts describe the selected files only.

| Selection    | Files | Pass | Fail | Skip | Passing harness subtests |
| ------------ | ----: | ---: | ---: | ---: | -----------------------: |
| Default      |    36 |   36 |    0 |    0 |                 85 of 85 |
| `--extended` |    38 |   36 |    0 |    2 |                 85 of 85 |

This snapshot uses Node.js 24.16.0 and the bundled revision. The default run includes 20 pixel comparisons and 16 harness files. The extended selection reports two skips.

- [display-003.xht](test/wpt/css/CSS2/box-display/display-003.xht) asks for visual inspection of a list marker.
- [important-vs-inline-003.html](test/wpt/css/css-cascade/important-vs-inline-003.html) uses a nested browsing context.

## Run individual files and local checkouts

After the build, use the Node command directly for clean JSON output or a focused rerun. Paths resolve from the WPT root, including the leading slash in a WPT URL.

```sh
node scripts/wpt.mjs --list
node scripts/wpt.mjs css/css-cascade/layer-basic.html css/css-flexbox/flex-basis-001.html
mkdir -p build
node scripts/wpt.mjs --extended --json > build/wpt-results.json
node scripts/wpt.mjs --root /path/to/wpt /dom/nodes/Document-getElementById.html
node scripts/wpt.mjs --root /path/to/wpt --artifacts build/wpt css/css-values/calc-width-block-1.html
node --test test/wpt-runner.mjs
```

Use `--root` with a trusted local WPT checkout. With just `--root`, the runner selects the same relative paths as the bundled suite. Use `--jobs` for 1–16 concurrent processes, default 2. The `--timeout` option sets the wall clock budget for each file in milliseconds, including process startup. The default is 15,000 ms. The upstream harness also applies its own timeouts.

Each report lists file and subtest totals separately. JSON includes assertion names, messages, available stacks and reference comparisons. `--artifacts` saves the test and differing reference screenshots in subdirectories numbered by input order. A timeout preserves completed subtests. The exit code is 0 for an all-pass run, 1 for any `FAIL`, `ERROR`, `TIMEOUT` or `SKIP`, and 2 for a configuration error. The extended run intentionally shows every skip.

## What runs

- **[Harness tests](https://web-platform-tests.org/writing-tests/testharness-api.html)** use upstream `testharness.js` and its result and completion callbacks. The adapter installs the engine’s view, styles, layout and form tracking on a jsdom document. It runs local classic scripts in source order on the fully parsed DOM before the load event. The results exercise this DOM and rendering integration separately from the public page script runtime.
- **[Reftests](https://web-platform-tests.org/writing-tests/reftests.html)** render HTML or XHTML through the public page API at 800 × 600. Classic scripts run in the page’s QuickJS runtime. The [dynamic positioning test](test/wpt/css/css-position/position-relative-005.html) changes the size of its containing block before capture. The runner compares every RGB pixel. At least one `match` reference must agree when present, and every `mismatch` reference must differ. The report includes both the number of differing pixels and the greatest per-channel difference.
- **Execution environment** uses local files and a synthetic WPT origin. The adapter resolves same-origin resources under the selected root and disables network APIs in the test window. It records skips for features that require a full WPT environment, including WPT server substitutions, testdriver, module scheduling, variants, deferred reftest capture and fuzzy comparisons. Tests that depend on parser timing, dynamic script loading or other browser services need the full [WPT environment](https://web-platform-tests.org/running-tests/).
- **Trust** each input as code with local Node.js privileges. A separate process per test provides a fresh environment and a deadline. Use only trusted fixtures and checkouts.

The [Ahem grid test](test/wpt/css/css-grid/grid-model/grid-display-grid-001.html) loads the [upstream Ahem font](test/wpt/fonts/Ahem.ttf) through the linked stylesheet. Four rows of glyphs form a 100 × 100 green square. The worker registers the local font for the lifetime of that file. External checkouts need `fonts/Ahem.ttf` for these tests. [Ahem](https://web-platform-tests.org/writing-tests/ahem.html) version 1.50 by Todd Fahrner and Myles C. Maxfield carries an embedded public-domain dedication with a Creative Commons Zero fallback.

The upstream test code retains the [3-Clause BSD license](test/wpt/LICENSE.md) and copyright of the web-platform-tests contributors. Both selections and the adapter diagnostics are opt-in development checks.
