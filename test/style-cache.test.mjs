import { deepEqual, equal, notEqual } from "node:assert/strict"
import { test } from "node:test"
import { JSDOM } from "jsdom"
import { calculate } from "specificity"
import { cascade } from "../dist/css-cascade.js"
import { computeStyles, length } from "../dist/style.js"

const viewport = { width: 640, height: 480 }

test("compound class matches and specificity agree with the DOM across scopes and edits", () => {
  const queries = [
    ".row.active",
    ".active.row",
    ".row.row",
    "div.row.active",
    "span.row",
    "section > .row",
    ".feed\t>\n.row.active",
    "#List .active.row",
    "#List>div.row",
    ".Feed .Row",
    ".row .active",
    "div .row",
    ".k.row",
    "svg > .icon",
    "lineargradient.icon",
    ".row[data-id]",
    ".row.a\\:b",
    ".feed > div .row",
  ]
  const css = queries.map((query, i) => query + "{margin-left:" + i + "px}").join("")
  for (const doctype of ["<!doctype html>", ""]) {
    const { document } = new JSDOM(
      doctype +
        "<style>" +
        css +
        ".row.active, :unknown-pseudo{color:red}</style>" +
        '<section class="feed" id="list"><div class="active row row K a:b" data-id>' +
        '<span class="row active"></span></div><div class="row active"></div></section>' +
        '<aside><div class="Row Active"></div></aside><svg><linearGradient class="icon"/></svg>',
    ).window
    function verify() {
      const elements = new Set(document.querySelectorAll("*"))
      const expected = queries.map((query) => new Set(document.querySelectorAll(query)))
      const match = cascade(document, viewport, new Map(), elements)
      for (const el of elements) {
        const actual = match(el, []).sort((a, b) => a.sourceOrder - b.sourceOrder)
        const selected = queries.filter((_, i) => expected[i].has(el))
        deepEqual(
          actual.map((block) => block.source.selector),
          selected,
        )
        deepEqual(
          actual.map((block) => block.specificity),
          selected.map((query) => calculate(query)),
        )
      }
    }
    verify()
    document.querySelector("section").className = "other"
    document.querySelector("aside").append(document.querySelector("div"))
    document.querySelector("span").className = "row"
    verify()
  }
})

test("repeated rows share styles only when their cascade and inherited context match", () => {
  const row = '<li><label style="padding: 2px !important">Text</label><input type=checkbox></li>'
  const { document } = new JSDOM(`<!doctype html><style>
    ul { --ink: navy; font-size: 16px }
    ul.dense { --ink: teal; font-size: 12px }
    label { color: var(--ink); padding: 6px; font-size: 1.5em }
    li:first-child > label { margin-left: 5px }
    input:checked { background: yellow }
    </style><ul>${row.repeat(4)}</ul><ul class="dense">${row.repeat(4)}</ul>`).window
  const labels = document.querySelectorAll("label")
  const inputs = document.querySelectorAll("input")
  inputs[3].checked = true
  const styles = computeStyles(document, viewport)
  equal(styles.get(labels[1]), styles.get(labels[2]))
  notEqual(styles.get(labels[0]), styles.get(labels[1]))
  equal(styles.get(labels[0])["margin-left"], "5px")
  equal(styles.get(labels[1])["padding-right"], "2px")
  equal(styles.get(labels[1])["font-size"], "24px")
  equal(styles.get(labels[1]).color, "navy")
  equal(styles.get(labels[5])["font-size"], "18px")
  equal(styles.get(labels[5]).color, "teal")
  equal(styles.get(inputs[3])["background-color"], "yellow")
  equal(styles.get(inputs[2])["background-color"], "white")

  inputs[2].checked = true
  inputs[3].checked = false
  labels[1].style.padding = "12px"
  const next = computeStyles(document, viewport)
  equal(next.get(labels[1])["padding-right"], "12px")
  equal(next.get(labels[2])["padding-right"], "2px")
  equal(next.get(inputs[2])["background-color"], "yellow")
  equal(next.get(inputs[3])["background-color"], "white")
  equal(styles.get(inputs[3])["background-color"], "yellow")
})

test("HTML defaults, dimensions, direction, and forced hidden state distinguish styles", () => {
  const { document } = new JSDOM(`<!doctype html>
    <img width="10"><img width="20"><img hidden width="20">
    <input><input type="hidden"><input type="text">
    <span style="padding-inline-start:12px"></span><span dir="rtl" style="padding-inline-start:12px"></span>
    <a>Plain</a><a href="/">Link</a>`).window
  const styles = computeStyles(document, viewport)
  const values = (tag, prop) => Array.from(document.querySelectorAll(tag), (e) => styles.get(e)[prop])
  deepEqual(values("img", "width"), ["10px", "20px", "20px"])
  deepEqual(values("img", "display"), ["inline", "inline", "none"])
  deepEqual(values("input", "display"), ["inline-block", "none", "inline-block"])
  deepEqual(values("span", "padding-right"), ["0px", "12px"])
  deepEqual(values("a", "text-decoration-line"), ["none", "underline"])
})

test("responsive reflow rechecks media, external sheet contents, selector matches and source order", () => {
  const { document } = new JSDOM(`<!doctype html>
    <link rel=stylesheet href="theme.css">
    <style>html{font-size:16px} @media (max-width:500px){html{font-size:10px}} .item{color:red}</style>
    <main><div class=item>First</div><div>Second</div></main>`).window
  const link = document.querySelector("link")
  const style = document.querySelector("style")
  const [first, second] = document.querySelectorAll("div")
  const sheets = new Map([[link, ".item{color:blue;padding:1rem}"]])
  const initial = computeStyles(document, viewport, sheets)
  equal(initial.get(first).color, "red")
  equal(initial.get(second).color, "black")
  const narrow = { width: 400, height: 600 }
  style.after(link)
  sheets.set(link, ".item{color:green;padding:2rem}")
  second.className = "item"
  const next = computeStyles(document, narrow, sheets)
  equal(next.get(second).color, "green")
  equal(next.get(second), next.get(first))
  equal(length(next.get(second)["padding-left"], 400, next.get(second), narrow), 20)
  equal(length(initial.get(first)["padding-left"], 640, initial.get(first), viewport), 16)
  link.setAttribute("disabled", "")
  style.textContent = ".item {color:purple}"
  equal(computeStyles(document, narrow, sheets).get(first).color, "purple")
})

test("editing and reordering identical sheets still respects cascade layers", () => {
  const a = "@layer base { p {color:teal!important; padding:3px} }"
  const b = "@layer accent { p {color:pink!important; padding:7px} }"
  const { document } = new JSDOM(`<style>${a}</style><style>${b}</style><p>Row</p>`).window
  const [first, second] = document.querySelectorAll("style")
  const p = document.querySelector("p")
  function result() {
    const s = computeStyles(document, viewport).get(p)
    return [s.color, s["padding-top"]]
  }
  deepEqual(result(), ["teal", "7px"])
  second.after(first)
  deepEqual(result(), ["pink", "3px"])
  first.textContent = b
  deepEqual(result(), ["pink", "7px"])
  first.textContent = a
  deepEqual(result(), ["pink", "3px"])
})

test("simple and complex selectors tie in stylesheet order across edits and invalid lists", () => {
  const { document } = new JSDOM(`<!doctype html><style>
    .first { color:red; margin-left:1px }
    [data-row] { color:blue; padding-left:2px }
    .last { margin-left:3px; padding-left:4px }
    .last, :unknown-pseudo { color:black !important }
    #row { width:80px; padding-right:6px }
    :is(#row) { width:90px }
    div { height:12px }
    DIV { height:14px }
    .a\\:b { border:3px solid }
  </style><div id=row class="last first last a:b" data-row></div><div id=row></div>`).window
  const [first, second] = document.querySelectorAll("div")
  const styles = computeStyles(document, viewport)
  const style = styles.get(first)
  equal(style.color, "blue")
  equal(style["margin-left"], "3px")
  equal(style["padding-left"], "4px")
  equal(style["border-left-width"], "3px")
  equal(style.width, "90px")
  equal(styles.get(second).width, "90px")
  equal(styles.get(second)["padding-right"], "6px")
  equal(style.height, "14px")
  first.removeAttribute("data-row")
  first.className = "first"
  first.id = "other"
  const next = computeStyles(document, viewport).get(first)
  equal(next.color, "red")
  equal(next.width, "auto")
  equal(next["margin-left"], "1px")
  equal(next["padding-left"], "0px")
})

test("class and ID matching uses ASCII case folding only in quirks mode", () => {
  for (const doctype of ["<!doctype html>", ""]) {
    const { document } = new JSDOM(
      doctype +
        `<style>
      .Row { color:red }
      #Item { width:30px }
      .k { height:40px }
      .end { margin-left:4px }
      .other { margin-right:5px }
      lineargradient { color:purple !important }
    </style><div id=item class="row\tK\fend other\u00a0token"></div>
    <svg><linearGradient class="Row" /></svg>`,
    ).window
    const styles = computeStyles(document, viewport)
    const style = styles.get(document.querySelector("div"))
    equal(style.color, doctype ? "black" : "red")
    equal(style.width, doctype ? "auto" : "30px")
    equal(style.height, "auto")
    equal(style["margin-left"], "4px")
    equal(style["margin-right"], "0px")
    equal(styles.get(document.querySelector("linearGradient")).color, "red")
  }
})
