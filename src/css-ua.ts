// HTML presentation defaults are a separate origin, so author declarations can revert to them.
const rules: Record<string, string> = Object.create(null)
function add(tags: string, declarations: string) {
  for (const tag of tags.split(" ")) rules[tag] = (rules[tag] ?? "") + declarations + ";"
}
add(
  "html body address article aside blockquote center details dialog div dl dt dd fieldset figcaption figure footer form header hgroup hr legend main nav ol p pre search section summary ul menu",
  "display:block",
)
add("area base datalist head link meta param script style template title source track", "display:none")
add("body", "margin:8px")
add("p pre blockquote figure dl ol ul menu", "margin-block:1em")
add("blockquote figure", "margin-inline:40px")
add("ul ol menu", "padding-inline-start:40px")
add("ol", "list-style-type:decimal")
add("ul menu", "list-style-type:disc")
add("li", "display:list-item")
add("dd", "margin-inline-start:40px")
add("center", "text-align:center")
add("hr", "margin:.5em auto;border:1px inset gray;overflow:hidden")
add("pre code kbd samp tt", "font-family:monospace")
add("pre", "white-space:pre")
add("b strong th", "font-weight:bolder")
add("i em var cite dfn address", "font-style:italic")
add("u ins", "text-decoration:underline")
add("s del strike", "text-decoration:line-through")
add("mark", "background-color:yellow;color:black")
add("small sub sup", "font-size:smaller")
add("sub", "vertical-align:sub")
add("sup", "vertical-align:super")
add("big", "font-size:larger")
for (const [i, size] of [2, 1.5, 1.17, 1, 0.83, 0.67].entries()) {
  add(
    "h" + (i + 1),
    `display:block;font-size:${size}em;font-weight:bold;margin-block:${[0.67, 0.83, 1, 1.33, 1.67, 2.33][i]}em`,
  )
}

add("table", "display:table;border-spacing:2px;box-sizing:border-box")
add("caption", "display:table-caption;text-align:center")
add("thead", "display:table-header-group")
add("tbody", "display:table-row-group")
add("tfoot", "display:table-footer-group")
add("tr", "display:table-row")
add("thead tbody tfoot tr", "vertical-align:middle")
add("th td", "display:table-cell;padding:1px;vertical-align:middle")
add("th", "text-align:center")
add("col", "display:table-column")
add("colgroup", "display:table-column-group")
add("fieldset", "margin-inline:2px;padding:.35em .75em .625em;border:2px groove #c0c0c0")
add("legend", "padding-inline:2px")
add("iframe", "border:2px inset")
add("video", "object-fit:contain")
add("img video canvas iframe", "overflow:clip")

// Use platform-neutral controls with familiar desktop browser dimensions.
add(
  "input select textarea button",
  "display:inline-block;font:13.3333px Arial,sans-serif;color:black;background-color:white;letter-spacing:normal;word-spacing:normal;text-transform:none;text-indent:0;text-align:start",
)
add("input", "padding:1px 2px;border:2px inset #767676")
add(
  "textarea",
  "font-family:monospace;white-space:pre-wrap;padding:2px;border:1px solid #767676;overflow:auto",
)
add(
  "select",
  "box-sizing:border-box;border:1px solid #767676;border-radius:2px;white-space:pre;overflow:clip",
)
add("option", "display:block;padding:0 2px 1px;white-space:nowrap")
const button =
  "box-sizing:border-box;text-align:center;padding:1px 6px;border:2px outset #767676;background-color:#efefef;border-radius:2px;"
add("button", button)

// List markers depend on at most two enclosing lists. Description lists
// suppress outer margins but don't contribute a second marker level.
function listDepth(element: Element) {
  let depth = 0
  for (let node = element.parentElement; node; node = node.parentElement) {
    const tag = node.localName
    if (tag === "ul" || tag === "ol" || tag === "menu" || (!depth && tag === "dl")) {
      if (++depth === 2) break
    }
  }
  return depth
}

export function userAgent(element: Element) {
  const tag = element.localName
  let value = rules[tag] ?? ""
  if (tag === "a" && element.hasAttribute("href"))
    value += "color:#0000ee;text-decoration:underline;cursor:pointer;"
  if (tag === "ul" || tag === "ol" || tag === "menu" || tag === "dl") {
    const depth = listDepth(element)
    if (depth) {
      value += "margin-block:0;"
      if (tag === "ul" || tag === "menu")
        value += depth === 2 ? "list-style-type:square;" : "list-style-type:circle;"
    }
  }
  if (tag === "input") {
    const type = element.getAttribute("type")?.toLowerCase()
    if (type === "checkbox" || type === "radio") {
      value += "box-sizing:border-box;width:13px;height:13px;padding:0;border:none;"
      value += type === "radio" ? "margin:3px 3px 0 5px;border-radius:50%;" : "margin:3px 3px 3px 4px;"
    } else {
      if (type !== "range") value += "overflow:clip;"
      if (type === "button" || type === "submit" || type === "reset") value += button + "white-space:pre;"
      else if (type === "search" || type === "color") value += "box-sizing:border-box;"
    }
  }
  if (element.hasAttribute("hidden") || (tag === "dialog" && !element.hasAttribute("open")))
    value += "display:none;"
  return value
}

export function hints(element: Element) {
  let result = ""
  if (/^(?:img|video|canvas|iframe|svg|table|td|th|col|input)$/.test(element.localName)) {
    for (const name of ["width", "height"]) {
      const attr = element.getAttribute(name)?.trim()
      if (attr && /^\d+(?:\.\d+)?%?$/.test(attr))
        result += name + ":" + attr + (attr.endsWith("%") ? ";" : "px;")
    }
  }
  const dir = element.getAttribute("dir")?.toLowerCase()
  if (dir === "rtl" || dir === "ltr") result += "direction:" + dir + ";"
  return result
}
