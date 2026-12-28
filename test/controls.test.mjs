import { test } from "node:test"
import assert from "node:assert/strict"
import { Page } from "browser-typescript"

async function fixture(t, html) {
  const page = new Page()
  t.after(() => page.close())
  await page.setContent("<!doctype html>" + html)
  return page
}

test("warm geometry reads skip the control tree, including after a no-op text assignment", async (t) => {
  const p = await fixture(t, '<p>Title</p><input value="same"><select><option>item</option></select>')
  const label = p.query("p"),
    input = p.query("input")
  const initial = p.boundingBox(label)
  const doc = p.document
  const query = doc.querySelectorAll.bind(doc)
  let queries = 0
  doc.querySelectorAll = (...args) => {
    queries++
    return query(...args)
  }
  for (let i = 0; i < 100; i++) {
    assert.deepEqual(p.boundingBox(label), initial)
    assert.equal(label.offsetWidth, Math.round(initial.width))
  }
  label.click()
  label.dispatchEvent(new doc.defaultView.MouseEvent("click", { bubbles: true }))
  input.value = "same"
  assert.equal(p.text(input), "same")
  assert.equal(queries, 0)
  input.value = "changed"
  assert.equal(p.text(input), "changed")
})

test("silent text edits, numeric steps and date assignments update rendered values synchronously", async (t) => {
  const p = await fixture(
    t,
    `
    <style>input:placeholder-shown { color: gray }</style>
    <input id="title" placeholder="Title"><textarea>abc</textarea>
    <input id="n" type="number" value="2"><input id="d" type="date" value="2025-08-10">
  `,
  )
  const title = p.query("#title"),
    text = p.query("textarea"),
    number = p.query("#n"),
    date = p.query("#d")
  assert.equal(p.style(title).color, "gray")
  title.value = "abc"
  assert.equal(p.style(title).color, "black")
  title.setRangeText("XY", 1, 2)
  assert.equal(p.text(title), "aXYc")
  text.value = "1224"
  assert.equal(p.text(text), "1224")
  text.setRangeText("3", 2, 3)
  assert.equal(p.text(text), "1234")
  number.valueAsNumber = 8
  assert.equal(p.text(number), "8")
  number.stepDown(2)
  assert.equal(p.text(number), "6")
  number.stepUp()
  assert.equal(p.text(number), "7")
  date.valueAsDate = new Date("2024-02-29T00:00:00Z")
  assert.equal(p.text(date), "2024-02-29")
  assert.throws(() => title.stepUp(), { name: "InvalidStateError" })
  assert.equal(p.text(title), "aXYc")
})

test("checked, indeterminate and RadioNodeList writes update sibling rules and radio groups", async (t) => {
  const p = await fixture(
    t,
    `
    <style>input:checked + span {color:red} input:indeterminate + span {color:green}</style>
    <form><input type="radio" name="size" value="s" checked><span id="small">Small</span>
    <input type="radio" name="size" value="l"><span id="large">Large</span></form>
    <input type="checkbox"><span id="flag">Include</span>
  `,
  )
  const radios = p.query("form").elements.namedItem("size")
  const label = (id) => p.style("#" + id).color
  assert.equal(label("small"), "red")
  radios.value = "l"
  assert.deepEqual([label("small"), label("large")], ["black", "red"])
  radios[0].checked = true
  assert.deepEqual([label("small"), label("large")], ["red", "black"])
  const box = p.query("input[type=checkbox]")
  box.checked = true
  assert.equal(label("flag"), "red")
  box.indeterminate = true
  assert.equal(label("flag"), "green")
})

test("select, option and options collection writes preserve duplicate and multiple selection changes", async (t) => {
  const p = await fixture(
    t,
    `
    <style>option:checked {color:blue}</style>
    <select><option value="one">One</option><option value="two">Two</option><option value="two">Also two</option></select>
    <select multiple><option selected>A</option><option selected>B</option></select>
  `,
  )
  const [select, multi] = p.queryAll("select")
  assert.equal(p.text(select), "One")
  select.selectedIndex = 1
  assert.equal(p.text(select), "Two")
  select.options.selectedIndex = 2
  assert.equal(p.text(select), "Also two")
  select.options[0].selected = true
  assert.equal(p.text(select), "One")
  select.value = "absent"
  assert.equal(p.text(select), "")
  assert.equal(p.style(multi.options[1]).color, "blue")
  multi.value = "A"
  assert.equal(multi.selectedOptions.length, 1)
  assert.notEqual(p.style(multi.options[1]).color, "blue")
})

test("native clicks expose pre-activation state and restore the view after cancellation", async (t) => {
  const p = await fixture(
    t,
    `
    <style>input:checked + span { color: red }</style>
    <label><input type="checkbox"><span>Toggle</span></label>
  `,
  )
  const input = p.query("input"),
    window = p.document.defaultView
  const color = () => p.style("span").color
  assert.equal(color(), "black")
  const during = []
  input.addEventListener("click", (event) => {
    during.push(color())
    event.preventDefault()
  })
  input.click()
  assert.equal(color(), "black")
  p.query("label").click()
  assert.equal(color(), "black")
  assert.equal(
    input.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })),
    false,
  )
  assert.equal(color(), "black")
  assert.deepEqual(during, ["red", "red", "red"])
})

test("reset listeners see live values before defaults are restored, including reset-button activation", async (t) => {
  const p = await fixture(
    t,
    `
    <form><input value="original"><textarea>start</textarea>
      <select><option>One</option><option>Two</option></select>
      <button type="reset">Reset</button>
    </form>
  `,
  )
  const input = p.query("input"),
    area = p.query("textarea"),
    form = p.query("form"),
    select = p.query("select")
  const values = () => [input, area, select].map((control) => p.text(control))
  assert.deepEqual(values(), ["original", "start", "One"])
  input.defaultValue = "new default"
  area.defaultValue = "new text"
  select.options[1].defaultSelected = true
  assert.deepEqual(values(), ["new default", "new text", "Two"])
  input.value = "typed"
  area.value = "edits"
  select.selectedIndex = 0
  const during = []
  form.addEventListener("reset", () => during.push(values()))
  form.reset()
  assert.deepEqual(values(), ["new default", "new text", "Two"])
  input.value = "again"
  p.query("button").click()
  assert.deepEqual(values(), ["new default", "new text", "Two"])
  assert.deepEqual(during, [
    ["typed", "edits", "One"],
    ["again", "new text", "Two"],
  ])
})

test("constraint validation invalidates styles even when a control's text stays constant", async (t) => {
  const p = await fixture(t, '<style>input:invalid{color:red}</style><form><input value="ok"></form>')
  const input = p.query("input")
  assert.equal(p.style(input).color, "black")
  input.setCustomValidity("Please revise")
  assert.equal(p.style(input).color, "red")
  input.setCustomValidity("")
  assert.equal(p.style(input).color, "black")
})

test("dynamically created and adopted inputs invalidate the page where they are attached", async (t) => {
  const from = await fixture(t, "<p>Source</p>")
  const to = await fixture(t, "<style>input:checked + span { color:red }</style><main>Destination</main>")
  const input = from.document.createElement("input")
  input.value = "initial"
  to.document.body.append(input)
  assert.equal(to.text(input), "initial")
  input.value = "moved"
  assert.equal(to.text(input), "moved")

  const form = from.document.createElement("form")
  form.innerHTML =
    "<select><option>North</option><option>South</option></select><input type=checkbox><span>Box</span>"
  to.document.body.append(form)
  assert.equal(to.text("select"), "North")
  to.query("select").options.selectedIndex = 1
  assert.equal(to.text("select"), "South")
  const box = to.query("input[type=checkbox]")
  let during
  box.addEventListener("click", (event) => {
    during = to.style("span").color
    event.preventDefault()
  })
  box.click()
  assert.equal(during, "red")
  assert.equal(to.style("span").color, "black")
})

test("validity selectors update before event handlers and clear after a native reset", async (t) => {
  const page = await fixture(
    t,
    `
    <style>input:user-invalid{color:red} input:user-valid{color:green}</style>
    <form><input required><button>Save</button></form>
  `,
  )
  const field = page.query("input"),
    form = page.query("form")
  const color = () => page.style(field).color
  const observed = []
  field.addEventListener("invalid", () => observed.push(color()))
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    observed.push(color())
  })
  assert.equal(color(), "black")
  form.requestSubmit()
  assert.equal(color(), "red")
  field.value = "filled"
  assert.equal(color(), "green")
  form.reset()
  assert.equal(color(), "black")
  field.value = "valid"
  assert.equal(color(), "black")
  page.query("button").click()
  assert.deepEqual(observed, ["red", "green"])
})

test("control accessors retain their public descriptors and DOM error behavior", async (t) => {
  const page = await fixture(t, "<input><textarea></textarea>")
  const realm = page.document.defaultView
  const input = page.query("input")
  const value = Object.getOwnPropertyDescriptor(realm.HTMLInputElement.prototype, "value")
  assert.equal(value.configurable, true)
  assert.equal(value.enumerable, true)
  assert.equal(value.get.length, 0)
  assert.equal(value.set.length, 1)
  assert.equal(value.set.name, "set value")
  assert.equal(value.set.call(input, "note"), undefined)
  assert.equal(value.get.call(input), "note")
  assert.equal(page.text(input), "note")
  assert.throws(() => value.set.call(page.query("textarea"), "other"), TypeError)
  assert.equal(realm.HTMLInputElement.prototype.stepUp.name, "stepUp")
  assert.equal(realm.EventTarget.prototype.dispatchEvent.length, 1)
})
