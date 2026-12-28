import assert from "node:assert/strict"
import test from "node:test"
import { Page } from "browser-typescript"

const url = "https://fixture.example/articles/story.html"

async function load(t, html, options = {}) {
  const page = new Page(options)
  t.after(() => page.close())
  await page.setContent(html, { url })
  return page
}

test("the winning selector arm, layer precedence and source order explain each physical longhand", async (t) => {
  const p = await load(
    t,
    `<style>
@layer base, theme;
@layer base {p, #note { color:red !important; width:32px }}
@layer theme {.card { color:green !important; width:25px; width:revert-layer }}
#note { color:blue !important; padding:var(--Pad); }
body { --Pad:12px 2em; font-size:20px }
</style>
<p id=note class=card style="color:purple; padding-inline-end:3px">Title</p>`,
  )
  const cascade = p.inspect("#note").cascade
  const { color, width } = cascade
  assert.equal(color.computed, "red")
  assert.equal(color.winner.selector, "#note")
  assert.deepEqual(color.winner.specificity, [1, 0, 0])
  assert.equal(color.winner.important, true)
  assert.equal(color.winner.layer, "base")
  assert.deepEqual(color.winner.source, { element: "p#note", url, sheetIndex: 0, line: 3, column: 25 })
  assert.deepEqual(
    color.overridden.map((rule) => rule.value),
    ["green", "blue", "purple"],
  )
  assert.equal(color.overridden.at(-1).origin, "inline")
  assert.equal(width.winner.value, "revert-layer")
  assert.equal(width.suppliedBy.layer, "base")
  assert.equal(width.computed, "32px")
  const right = cascade["padding-right"]
  assert.equal(right.winner.property, "padding-inline-end")
  assert.equal(right.computed, "3px")
  assert.deepEqual(right.winner.source, { element: "p#note", url, line: 1, column: 15 })
  assert.equal(right.overridden[0].property, "padding")
  assert.equal(right.overridden[0].resolved, "2em")
  assert.deepEqual(right.overridden[0].variables, { "--Pad": "12px 2em" })
  assert.equal(cascade["padding-top"].winner.resolved, "12px")
  assert.equal(cascade["--Pad"].inheritedFrom, "body")
  assert.equal(cascade["font-size"].computed, "20px")
  assert.deepEqual(JSON.parse(JSON.stringify(cascade)), cascade)
  p.document.querySelector("p").style.setProperty("color", "orange", "important")
  const updated = p.inspect("p", { properties: ["COLOR"] }).cascade
  assert.deepEqual(Object.keys(updated), ["color"])
  assert.equal(updated.color.winner.origin, "inline")
  assert.equal(updated.color.overridden[0].value, "red")
  assert.equal(color.winner.value, "red")
})

test("invalid values, computed invalidity, fallback variables and inherited aliases retain their sources", async (t) => {
  const p = await load(
    t,
    `<style>
  main { color:navy; width:111px; --n:10px; --alias:var(--n); font-size:1.25em }
  #child { --n:20px; --x:var(--y); --y:var(--x); color:green; color:var(--missing);
   padding:var(--x, var(--alias)); padding-left:-1px; width:inherit; font-size:bogus }
  </style><main id=host><div id=child></div></main>`,
  )
  const c = p.inspect("#child").cascade
  assert.equal(c.color.winner.invalidAtComputedValueTime, true)
  assert.equal(c.color.winner.resolved, null)
  assert.equal(c.color.computed, "navy")
  assert.equal(c.color.overridden[0].value, "green")
  assert.equal(c.color.suppliedBy.selector, "main")
  assert.equal(c.color.inheritedFrom, "main#host")
  assert.equal(c.width.winner.value, "inherit")
  assert.equal(c.width.suppliedBy.value, "111px")
  assert.equal(c.width.computed, "111px")
  assert.equal(c["font-size"].computed, "20px")
  assert.equal(c["font-size"].winner.source.element, "main#host")
  assert.equal(c["font-size"].invalid[0].value, "bogus")
  assert.equal(c["padding-left"].invalid[0].value, "-1px")
  assert.equal(c["padding-left"].computed, "10px")
  assert.deepEqual(c["padding-left"].winner.variables, { "--x": null, "--alias": "10px" })
  assert.equal(c["--x"].winner.invalidAtComputedValueTime, true)
  assert.equal(c["--alias"].inheritedFrom, "main#host")
  assert.deepEqual(c["--alias"].winner.variables, { "--n": "10px" })
  assert.equal(c["--n"].computed, "20px")
  assert.deepEqual(p.inspect("#child", { properties: [] }).cascade, {})
  const filtered = p.inspect("#child", { properties: ["--n", "--N", "position", "__proto__"] }).cascade
  assert.equal(filtered["--n"].computed, "20px")
  assert.equal(filtered["--N"].computed, null)
  assert.equal(filtered.position.winner, null)
  assert.equal(filtered.position.computed, "static")
  assert.equal(filtered.__proto__.computed, null)
})

test("embedded and linked imports point to original CSS coordinates after redirects and wrapper insertion", async (t) => {
  const requests = []
  const p = await load(
    t,
    `<base href="/styles/"><style>@import "one.css" screen;
p { height:11px }</style>
<link rel="stylesheet" href="entry.css">
<p>Title</p>`,
    {
      fetch: async (target) => {
        requests.push(target.pathname)
        switch (target.pathname) {
          case "/styles/entry.css":
            return Response.redirect("https://fixture.example/nested/main.css")
          case "/nested/main.css":
            return new Response('@import "tokens.css" layer(theme) screen;\np { width:83px }')
          case "/nested/tokens.css":
            return new Response('@import "colors.css" screen;\n\np { --Size: 10px }')
          case "/nested/colors.css":
            return new Response("/* theme */\r\np {\r\n  color: navy;\r\n}")
          case "/styles/one.css":
            return new Response("p { padding:8px }")
          default:
            throw new Error("Unexpected request " + target)
        }
      },
    },
  )
  const c = p.inspect("p").cascade
  assert.deepEqual(c.color.winner.source, {
    element: "p",
    url: "https://fixture.example/nested/colors.css",
    sheetIndex: 1,
    line: 3,
    column: 3,
  })
  assert.equal(c.color.winner.layer, "theme")
  assert.deepEqual(c["--Size"].winner.source, {
    element: "p",
    url: "https://fixture.example/nested/tokens.css",
    sheetIndex: 1,
    line: 3,
    column: 5,
  })
  assert.deepEqual(c.width.winner.source, {
    element: "p",
    url: "https://fixture.example/nested/main.css",
    sheetIndex: 1,
    line: 2,
    column: 5,
  })
  assert.deepEqual(c.height.winner.source, { element: "p", url, sheetIndex: 0, line: 2, column: 5 })
  assert.equal(c["padding-left"].winner.source.url, "https://fixture.example/styles/one.css")
  p.document.querySelector("style").textContent = "p { color: orange }"
  assert.deepEqual(p.inspect("p").cascade.color.winner.source, {
    element: "p",
    url,
    sheetIndex: 0,
    line: 1,
    column: 5,
  })
  assert.equal(requests.length, 5)
})

test("user-agent and presentation rules, repeated sheets and media changes use the current DOM", async (t) => {
  const css = "<style>img { width:50px } @media (width < 600px) {img {width:60px}}</style>"
  const p = await load(
    t,
    css +
      css +
      '<img width=30><input type=hidden style="display:block!important"><p style="display:revert">x</p>',
  )
  const first = p.inspect("img").cascade.width
  assert.equal(first.winner.source.sheetIndex, 1)
  assert.equal(first.overridden[0].source.sheetIndex, 0)
  assert.equal(first.overridden[1].origin, "presentation")
  assert.equal(first.overridden[1].value, "30px")
  p.resize({ width: 400, height: 300 })
  assert.equal(p.inspect("img").cascade.width.computed, "60px")
  const display = p.inspect("input").cascade.display
  assert.equal(display.winner.origin, "user-agent")
  assert.equal(display.winner.important, true)
  assert.equal(display.overridden[0].origin, "inline")
  assert.equal(display.computed, "none")
  const paragraph = p.inspect("p").cascade.display
  assert.equal(paragraph.suppliedBy.origin, "user-agent")
  assert.equal(paragraph.computed, "block")
})

test("source resolution follows repeated inheritance and consecutive layer rollbacks", async (t) => {
  const p = await load(
    t,
    `<style>
    @layer base { p {width:240px} }
    @layer middle { p {width:70px; width:revert-layer} }
    @layer final { p {width:revert-layer} }
    body { color:navy } section, p { color:inherit }
  </style><section><p>Title</p></section>`,
  )
  const { color, width } = p.inspect("p").cascade
  assert.equal(color.winner.selector, "p")
  assert.equal(color.suppliedBy.selector, "body")
  assert.equal(color.inheritedFrom, "body")
  assert.equal(color.computed, "navy")
  assert.equal(width.winner.layer, "final")
  assert.equal(width.suppliedBy.layer, "base")
  assert.equal(width.suppliedBy.value, width.computed)
})

test("nested layers preserve parent and sibling order when reopened with qualified names", async (t) => {
  const p = await load(
    t,
    `<style>
      @layer base.palette, theme, base.reset;
      @layer base {
        p { width:31px; color:black!important }
        @layer reset { p { width:52px; color:red!important } }
        @layer palette { p { height:17px; color:blue!important } }
      }
      @layer theme { @layer palette { p { height:23px; color:orange!important } } }
    </style><style>
      @layer base.palette { p { color:green!important; height:43px } }
      @layer base { @layer { #card { width:85px; color:purple!important } } }
    </style><p id=card>Title</p>`,
  )
  const { color, width, height } = p.inspect("p").cascade
  assert.equal(width.computed, "31px")
  assert.equal(width.winner.layer, "base")
  assert.equal(width.overridden[0].layer, "base.#0")
  assert.equal(height.computed, "23px")
  assert.equal(height.winner.layer, "theme.palette")
  assert.deepEqual(
    height.overridden.map((r) => r.layer),
    ["base.palette", "base.palette"],
  )
  assert.equal(color.computed, "green")
  assert.equal(color.winner.layer, "base.palette")
  assert.equal(color.winner.source.sheetIndex, 1)
  assert.deepEqual(
    color.overridden.map((r) => r.value),
    ["blue", "red", "purple", "black", "orange"],
  )
})

test("custom properties and inline style roll back to the previous author layer before substitution", async (t) => {
  const p = await load(
    t,
    `<style>
    body { --tone:orange; --size:55px; }
    @layer base { p { --tone:var(--brand); width:40px; } }
    @layer overrides {
      p { --tone:red; --size:20px }
      p { --tone:revert-layer; --size:REVERT-LAYER }
    }
    p { --brand:green; color:var(--tone); height:var(--size); width:200px; }
  </style><p style="width:revert-layer">Title</p>`,
  )
  const c = p.inspect("p").cascade
  assert.equal(c.color.computed, "green")
  assert.equal(c["--tone"].suppliedBy.layer, "base")
  assert.equal(c["--tone"].suppliedBy.value, "var(--brand)")
  assert.deepEqual(c["--tone"].suppliedBy.variables, { "--brand": "green" })
  assert.equal(c["--size"].inheritedFrom, "body")
  assert.equal(c.height.computed, "55px")
  assert.equal(c.width.winner.origin, "inline")
  assert.equal(c.width.suppliedBy.origin, "stylesheet")
  assert.equal(c.width.computed, "200px")
})
