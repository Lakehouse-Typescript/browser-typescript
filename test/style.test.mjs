import { deepEqual, equal, ok } from "node:assert/strict"
import { test } from "node:test"
import { JSDOM } from "jsdom"
import { computeStyles, installMedia, length } from "../dist/style.js"

const viewport = { width: 800, height: 600 }
function fixture(markup, size = viewport) {
  const { document } = new JSDOM("<!doctype html>" + markup).window
  const styles = computeStyles(document, size)
  return (selector) => styles.get(document.querySelector(selector))
}

test("HTML defaults give layout the right formatting roles and control edges", () => {
  const get = fixture(`<h1>Title</h1><ol><li><a href="./">Link</a></li></ol><p hidden>Hidden</p>
    <table><tr><th>Heading</th><td>Cell</td></tr></table>
    <button>Click</button><input type=hidden style="display:block"><input type=checkbox>
    <textarea></textarea><img width=35 height=20><br>`)
  equal(get("body")["margin-left"], "8px")
  equal(get("h1")["font-size"], "32px")
  equal(get("h1")["font-weight"], "700")
  equal(get("li")["list-style-type"], "decimal")
  equal(get("li").display, "list-item")
  equal(get("a")["text-decoration-line"], "underline")
  equal(get("[hidden]").display, "none")
  equal(get("table").display, "table")
  equal(get("td").display, "table-cell")
  equal(get("th")["text-align"], "center")
  equal(get("button")["box-sizing"], "border-box")
  equal(get("button")["padding-right"], "6px")
  equal(get("button")["border-left-width"], "2px")
  equal(get("[type=hidden]").display, "none")
  equal(get("[type=checkbox]").width, "13px")
  equal(get("textarea")["white-space"], "pre-wrap")
  equal(get("img").height, "20px")
  equal(get("br").display, "inline")
})

test("cascade respects selector lists, specificity, inline styles and !important", () => {
  const get = fixture(`<style>
    .one, #unrelated { color: red; background: yellow; padding:16px; }
    #x:where(.one) {padding-top:7px}
    :is(#x,.none) {padding-top:9px}
    p.one {color:teal; background:blue!important; margin:4px!important}
    .one {padding:14px; margin:9px!important}
    :where(#x) { color: purple }
    #x {color: not-a-color}
    </style><p id=x class=one style="background:orange; margin-top:12px!important"></p>`)
  const p = get("p")
  equal(p.color, "teal")
  equal(p["padding-top"], "9px")
  equal(p["padding-right"], "14px")
  equal(p["margin-top"], "12px")
  equal(p["margin-right"], "4px")
  equal(p["background-color"], "blue")
})

test("linked styles participate in source order and use each new viewport", () => {
  const { document } = new JSDOM(`<style>p {color: red}</style>
    <link rel=stylesheet href="local.css" media="screen and (min-width: 40em)">
    <link rel="alternate stylesheet" href="alt.css">
    <style media="print">p {color:orange}</style>
    <style>p{padding:8px} @media (orientation:portrait){p{margin:12px}}</style><p>x</p>`).window
  const p = document.querySelector("p")
  const sheets = new Map(
    Array.from(document.querySelectorAll("link"), (el, i) => [
      el,
      i ? "p{color:black}" : "p{color:green; padding:4px}",
    ]),
  )
  const wide = computeStyles(document, viewport, sheets).get(p)
  const narrow = computeStyles(document, { width: 300, height: 600 }, sheets).get(p)
  equal(wide.color, "green")
  equal(wide["padding-bottom"], "8px")
  equal(narrow.color, "red")
  equal(narrow["margin-left"], "12px")
  equal(wide["margin-left"], "0px")
})

test("media ranges, nested conditions and feature queries", () => {
  const get = fixture(`<style>
    html {font-size:30px}
    @media print, only screen and (36em <= width < 900px) and (min-aspect-ratio:4/3) {
      @supports (display:grid) {main {display:grid}}
    }
    @media not screen and (max-height:500px) {main{color:green}}
    @media (width > 900px) or ((orientation:landscape) and (height:600px)) {main{padding:12px}}
    @media (prefers-color-scheme:dark) {main{color:orange}}
  </style><main></main>`)
  equal(get("main").display, "grid")
  equal(get("main").color, "green")
  equal(get("main")["padding-top"], "12px")
})

test("layers reverse precedence for important declarations, nesting preserves source order", () => {
  const get = fixture(`<style>
    @layer base, theme;
    @layer theme {p {color:pink!important; width:20px}}
    @layer base {#p {color:navy!important; width:10px}}
    main { & > #p {color:orange!important; padding:5px} }
    </style><main><p id=p></p></main>`)
  const p = get("p")
  equal(p.color, "navy")
  equal(p.width, "20px")
  equal(p["padding-top"], "5px")
})

test("custom properties resolve on the defining element and respect nested fallbacks", () => {
  const get = fixture(`<style>
    :root {--base: 3px; --alias:var(--base); --Accent:teal}
    div {--base:11px; --gap:var(--missing, var(--base)); padding:var(--alias) var(--gap);
       padding-bottom:9px; border: var(--base) solid var(--Accent);color:var(--accent, rgb(1, 2, 3))}
    span {color:red;color:var(--unknown); --a:var(--b); --b:var(--a); width:var(--b, 33px)}
  </style><div><span></span></div>`)
  const div = get("div")
  equal(div["padding-top"], "3px")
  equal(div["padding-right"], "11px")
  equal(div["padding-bottom"], "9px")
  equal(div["border-top-width"], "11px")
  equal(div["border-top-color"], "teal")
  equal(div.color, "rgb(1, 2, 3)")
  equal(get("span").color, div.color)
  equal(get("span").width, "33px")
})

test("CSS-wide keywords restore inherited, initial and HTML default values", () => {
  const get =
    fixture(`<style>body{color:blue;padding:5px} p{color:unset; padding:inherit;display:inline;display:revert}
  span {color:initial;margin:unset} </style><p><span>Text</span></p>`)
  equal(get("p").color, "blue")
  equal(get("p")["padding-bottom"], "5px")
  equal(get("p").display, "block")
  equal(get("span").color, "black")
  equal(get("span")["margin-top"], "0px")
})

test("font metrics and units compute before children inherit", () => {
  const get = fixture(`<style>
    html {font-size:1.25rem}
    div {font:italic 600 150%/1.5 Arial,sans-serif; letter-spacing:.1em;word-spacing:1rem}
    span {font-size:50%}
    p {line-height:120%}
    b {font-size:2rem}
  </style><div><span></span><p><b></b></p></div>`)
  const div = get("div"),
    span = get("span")
  equal(div["font-size"], "30px")
  equal(div["font-style"], "italic")
  equal(div["font-weight"], "600")
  equal(span["font-size"], "15px")
  equal(span["line-height"], "1.5")
  equal(span["letter-spacing"], "3px")
  equal(span["word-spacing"], "20px")
  equal(get("b")["font-size"], "40px")
  equal(get("b")["line-height"], "36px")
})

test("shorthands provide physical dimensions, flex, grid and paint properties", () => {
  const get = fixture(`<div dir=rtl style="margin-inline:2px 3px;padding-block:6px 9px; inset-inline-start:5%;
    border:solid currentcolor; border-top:none; border-radius:10px 5px; color:olive;flex:2;flex-flow:column wrap; gap:8px 12px;
    grid:auto / repeat(2,1fr); grid-column:1 / span 2; background:linear-gradient(red,blue) yellow;
    box-shadow:2px 2px 3px black; text-align:right; white-space:nowrap; text-decoration:underline"></div>`)
  const d = get("div")
  equal(d["margin-right"], "2px")
  equal(d["margin-left"], "3px")
  equal(d["padding-bottom"], "9px")
  equal(d.right, "5%")
  equal(d["border-top-width"], "0px")
  equal(d["border-left-width"], "3px")
  equal(d["border-left-color"], "olive")
  equal(d["border-top-right-radius"], "5px")
  deepEqual(
    ["grow", "shrink", "basis", "direction", "wrap"].map((n) => d["flex-" + n]),
    ["2", "1", "0%", "column", "wrap"],
  )
  equal(d["row-gap"], "8px")
  equal(d["column-gap"], "12px")
  equal(d["grid-template-columns"], "repeat(2, 1fr)")
  equal(d["grid-column-end"], "span 2")
  ok(d["background-image"].startsWith("linear-gradient("))
  equal(d["background-color"], "yellow")
  ok(d["box-shadow"].includes("3px"))
  equal(d["text-align"], "right")
  equal(d["white-space"], "nowrap")
  equal(d["text-decoration-line"], "underline")
})

test("lengths combine viewport, root, element and absolute units with CSS math", () => {
  const style = fixture("<style>html{font-size:20px} body{font-size:12px}</style><body>")("body")
  const px = (value) => length(value, 300, style, viewport, -1)
  equal(px("calc(2 * (3rem + 10%))"), 180)
  equal(px("clamp(1px, min(24vw, 6rem), 150px)"), 120)
  equal(px("calc(100% - 2em)"), 276)
  equal(px("max(12svh, 10dvw, 15vmin)"), 90)
  equal(px("calc(1in + 12pt + 1pc)"), 128)
  equal(px("calc(8px / 2 + 3px * 5)"), 19)
  for (const v of [
    undefined,
    "auto",
    "",
    "none",
    "12oops",
    "calc(2px/0)",
    "calc(2px + )",
    "min(6px,)",
    "2em garbage",
  ])
    equal(px(v), -1)
})

test("invalid CSS is isolated while valid declarations remain effective", () => {
  const get =
    fixture(`<style>p {invalid; padding:4px; color:red} p:unknown {color:teal} p {width:20px}</style>
    <p style="margin:8px; invalid; border:1px solid;"></p>`)
  const p = get("p")
  equal(p.color, "red")
  equal(p.width, "20px")
  equal(p["padding-top"], "4px")
  equal(p["margin-left"], "8px")
  equal(p["border-top-width"], "1px")
})

test("live media queries track viewport changes and notify only on a transition", () => {
  const { window } = new JSDOM()
  let size = { width: 320, height: 600 }
  installMedia(window, () => size)
  const query = window.matchMedia("screen and (width >= 30em) and (prefers-color-scheme: light)")
  ok(query instanceof window.MediaQueryList)
  equal(query.matches, false)
  const changes = []
  let legacy = 0
  const listener = () => legacy++
  query.addListener(listener)
  query.onchange = (event) => {
    ok(event instanceof window.MediaQueryListEvent)
    equal(event.target, query)
    equal(event.matches, query.matches)
    equal(event.media, query.media)
    changes.push(event.matches)
  }
  function resize(width) {
    size = { ...size, width }
    window.dispatchEvent(new window.Event("resize"))
  }
  resize(480)
  resize(500)
  query.removeListener(listener)
  resize(400)
  equal(legacy, 1)
  deepEqual(changes, [true, false])
  equal(window.matchMedia("(width: 400px)").matches, true)
  equal(window.matchMedia("(orientation: landscape)").matches, false)
  equal(window.matchMedia("not all").matches, false)
  window.close()
})

test("computed display, overflow, borders and opacity follow browser constraints", () => {
  const get = fixture(`<div style="display:flex"><span>content</span><i style="display:inline-grid"></i></div>
    <b style="position:absolute;overflow-x:hidden;opacity:1.5;border:.75px solid;border-bottom-width:2.75px"></b>
    <pre>code</pre><pre style="all:unset">text</pre><ul><li><ul><li>nested</li></ul></li></ul>`)
  equal(get("span").display, "block")
  equal(get("i").display, "grid")
  equal(get("b").display, "block")
  equal(get("b")["overflow-y"], "auto")
  equal(get("b").opacity, "1")
  equal(get("b")["border-top-width"], "1px")
  equal(get("b")["border-bottom-width"], "2px")
  equal(get("pre")["font-size"], "13px")
  equal(get("pre+pre")["white-space"], "normal")
  equal(get("ul ul")["list-style-type"], "circle")
  equal(get("ul ul")["margin-top"], "0px")
})

test("root inheritance, layer rollback and custom-property fallback cycles", () => {
  const get = fixture(`<style>
    html {all: inherit; --space: 10px; --cycle: var(--space, var(--cycle))}
    @layer base, override;
    @layer base { div { color: green; padding: var(--cycle, 20px) } }
    @layer override {div { color: red } div { color: revert-layer }}
    div { & > [data-tag='&'] {margin:12px} }
  </style><div><span data-tag="&"></span></div>`)
  equal(get("html").display, "block")
  equal(get("div").color, "green")
  equal(get("div")["padding-top"], "20px")
  equal(get("span")["margin-top"], "12px")
})
