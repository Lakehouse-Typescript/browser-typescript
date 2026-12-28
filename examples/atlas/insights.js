;(function () {
  const atlas = window.atlas
  const container = document.getElementById("insights")
  const el = (id) => document.getElementById("ins-" + id)
  const categories = [
    { id: "stay", name: "Lodging", color: "#19644f" },
    { id: "transit", name: "Transport", color: "#79ae9b" },
    { id: "food", name: "Food & drink", color: "#e4ac56" },
    { id: "activity", name: "Activities", color: "#ed653d" },
    { id: "shop", name: "Shopping", color: "#627f9e" },
    { id: "other", name: "Other", color: "#ae8197" },
  ]
  const lookup = (id) => categories.find((cat) => cat.id === id)
  const days = [1, 2, 3]
  const defaults = [
    [1, "Interlaken guesthouse", "stay", 142],
    [1, "Train from Bern", "transit", 34],
    [1, "Market lunch", "food", 26],
    [2, "Lauterbrunnen lodge", "stay", 158],
    [2, "Valley shuttle", "transit", 16],
    [2, "Lunch at the hut", "food", 32],
    [3, "Lakeside lunch", "food", 34],
    [3, "Train to Bern", "transit", 46],
  ]
  // Store amounts in centimes. Itinerary and shop totals stay in their source views.
  const stateKey = "insights"
  const state = atlas.read(stateKey, null)
  const valid = (value) => Number.isSafeInteger(value) && value > 0 && value <= 99999999
  let budget = state && valid(state.budget) ? state.budget : 95000
  const expenses =
    state && Array.isArray(state.expenses)
      ? state.expenses.filter(
          (x) =>
            x && valid(x.cents) && days.includes(x.day) && lookup(x.category) && typeof x.name === "string",
        )
      : defaults.map(([day, name, category, chf]) => ({ day, name, category, cents: chf * 100 }))
  let filteredDay = 0,
    filteredCategory = "",
    editing = -1,
    removed = null
  const persist = () => atlas.write(stateKey, { budget, expenses })
  function number(cents) {
    const amount = Math.round(cents)
    const whole = String(Math.floor(amount / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, "’")
    return whole + (amount % 100 ? "." + String(amount % 100).padStart(2, "0") : "")
  }
  const money = (cents) => "CHF " + number(cents)
  const sum = (entries) => entries.reduce((total, item) => total + item.cents, 0)
  const escape = (value) =>
    String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  function readAmount(input) {
    const raw = input.value.trim().replace(",", ".").replace(/['’]/g, "")
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return 0
    const cents = Math.round(Number(raw) * 100)
    return valid(cents) ? cents : 0
  }
  function allCosts() {
    const trip = atlas.trip()
    const rows = expenses.map((item, index) => ({ ...item, index }))
    for (const stop of trip.stops) {
      const cents = Math.round(Number(stop.cost) * 100)
      if (cents > 0)
        rows.push({
          name: stop.name,
          day: Number(stop.day),
          category: "activity",
          cents,
          source: "Itinerary",
        })
    }
    for (const order of trip.purchases) {
      const cents = Math.round(Number(order.total) * 100)
      if (cents > 0)
        rows.push({
          name: "Gear order " + order.id,
          day: Number(order.day),
          category: "shop",
          cents,
          source: "Shop order",
        })
    }
    return rows.sort((a, b) => a.day - b.day)
  }
  function summary(total) {
    const pct = Math.round((total / budget) * 100)
    el("total").textContent = money(total)
    el("total").classList.toggle("ins-large", money(total).length > 10)
    container.classList.toggle("ins-wide-amount", money(total).length > 10 || money(budget).length > 10)
    el("limit").textContent = "of " + money(budget) + " budget"
    el("left").textContent = money(Math.abs(budget - total)) + (budget >= total ? " left" : " over budget")
    el("percent").textContent = pct + "% used"
    el("progress").style.width = Math.min(100, (total / budget) * 100) + "%"
    el("meter").setAttribute("aria-valuenow", Math.min(100, pct))
    el("meter").setAttribute("aria-valuetext", pct + " percent used")
    container.classList.toggle("ins-over", total > budget)
    el("average").textContent = money(total / 3) + " per day"
  }
  function daily(rows) {
    const amounts = days.map((day) => {
      const entries = rows.filter((x) => x.day === day)
      return {
        day,
        total: sum(entries),
        parts: categories.map((cat) => sum(entries.filter((x) => x.category === cat.id))),
      }
    })
    const max = Math.max(10000, ...amounts.map((x) => x.total))
    const step = Math.pow(10, Math.floor(Math.log10(max)) - 1)
    const interval = Math.ceil(max / (step * 4)) * step
    const ceiling = interval * 4
    const scale = (value) => (value >= 100000 ? Number((value / 100000).toFixed(1)) + "k" : number(value))
    el("scale").innerHTML = [4, 3, 2, 1, 0].map((i) => "<span>" + scale(interval * i) + "</span>").join("")
    const canvas = el("chart")
    const ctx = canvas.getContext("2d")
    const w = canvas.width,
      h = canvas.height
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = "#e4eae5"
    for (let i = 0; i < 5; i++) ctx.fillRect(0, Math.min(h - 2, (i * h) / 4), w, 2)
    const bar = w / 6
    for (const [i, entry] of amounts.entries()) {
      const x = ((i + 0.5) * w) / 3 - bar / 2
      const height = Math.round((h * entry.total) / ceiling)
      if (!height) continue
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x, h - height, bar, height, [Math.min(14, height / 2), Math.min(14, height / 2), 0, 0])
      ctx.clip()
      let accumulated = 0
      for (const [index, value] of entry.parts.entries()) {
        if (!value) continue
        const bottom = h - Math.round((h * accumulated) / ceiling)
        accumulated += value
        const top = h - Math.round((h * accumulated) / ceiling)
        ctx.fillStyle = categories[index].color
        ctx.fillRect(x, top, bar, Math.max(1, bottom - top - (bottom === h ? 0 : 2)))
      }
      ctx.restore()
    }
    el("days").innerHTML = amounts
      .map(({ day, total }) => {
        const y = Math.round(144 * (1 - total / ceiling))
        return (
          '<button type="button" class="ins-day" aria-controls="ins-rows" title="Filter expenses by day" data-ins-day="' +
          day +
          '" aria-pressed="' +
          (filteredDay === day) +
          '" aria-label="Day ' +
          day +
          ", " +
          money(total) +
          '. Filter expenses">' +
          '<span class="ins-day-value" style="top:' +
          y +
          'px"><span class="ins-value-ink">' +
          number(total) +
          '</span></span><span class="ins-day-name">Day ' +
          day +
          "</span></button>"
        )
      })
      .join("")
  }
  function breakdown(rows) {
    const selected = rows.filter((x) => !filteredDay || filteredDay === x.day)
    const total = sum(selected)
    el("day-label").textContent = filteredDay ? "Day " + filteredDay : "All days"
    const groups = categories
      .map((cat) => ({ ...cat, total: sum(selected.filter((x) => x.category === cat.id)) }))
      .filter((cat) => cat.total || filteredCategory === cat.id)
      .sort((a, b) => b.total - a.total)
    el("categories").innerHTML =
      groups
        .map((cat) => {
          const pct = total ? Math.round((cat.total / total) * 100) : 0
          return (
            '<button type="button" class="ins-category" data-ins-category="' +
            cat.id +
            '" aria-controls="ins-rows" title="Filter expenses by category" aria-pressed="' +
            (filteredCategory === cat.id) +
            '">' +
            '<span class="ins-dot" style="background:' +
            cat.color +
            '"></span><span>' +
            escape(cat.name) +
            "</span>" +
            '<span class="ins-category-ratio">' +
            pct +
            '%</span><strong class="ins-category-amount">' +
            money(cat.total) +
            "</strong></button>"
          )
        })
        .join("") || '<p class="ins-muted">Add a cost to see your category breakdown.</p>'
  }
  function ledger(rows) {
    const selected = rows.filter(
      (x) =>
        (!filteredDay || x.day === filteredDay) && (!filteredCategory || x.category === filteredCategory),
    )
    const filters = []
    if (filteredDay) filters.push("Day " + filteredDay)
    if (filteredCategory) filters.push(lookup(filteredCategory).name)
    el("clear").hidden = !filters.length
    el("ledger-filter").hidden = !filters.length
    el("ledger-filter").textContent = filters.join(" · ")
    el("count").textContent = String(selected.length)
    el("subtotal").textContent = money(sum(selected))
    el("rows").innerHTML = selected
      .map((row) => {
        const cat = lookup(row.category)
        const action = row.source
          ? row.source
          : '<button class="ins-link" type="button" data-ins-edit="' +
            row.index +
            '" aria-label="Edit ' +
            escape(row.name) +
            '">Edit</button>'
        return (
          '<div class="ins-line" role="listitem"><span class="ins-line-day ins-muted">Day ' +
          row.day +
          "</span>" +
          '<span class="ins-line-name">' +
          escape(row.name) +
          "</span>" +
          '<span class="ins-line-category"><span class="ins-dot" style="background:' +
          cat.color +
          '"></span>' +
          escape(cat.name) +
          "</span>" +
          '<strong class="ins-line-amount">' +
          money(row.cents) +
          '</strong><span class="ins-line-source">' +
          action +
          "</span></div>"
        )
      })
      .join("")
    el("empty").hidden = !!selected.length
    el("empty-note").textContent = filters.length
      ? "Change your filters or add an expense here."
      : "Add your first expense or choose a stop in the itinerary."
  }
  function render() {
    const rows = allCosts()
    summary(sum(rows))
    daily(rows)
    breakdown(rows)
    ledger(rows)
  }

  function message(text, error = false) {
    el("message").hidden = !text
    el("message").classList.toggle("ins-error", error)
    el("message-text").textContent = text
    el("undo").hidden = !removed || error
  }
  function closeEditor() {
    el("budget-form").hidden = true
    el("expense-form").hidden = true
    el("edit-budget").setAttribute("aria-expanded", "false")
    el("add").setAttribute("aria-expanded", "false")
    editing = -1
  }
  function openEditor(index) {
    closeEditor()
    message("")
    removed = null
    if (index === "budget") {
      el("budget-form").hidden = false
      el("edit-budget").setAttribute("aria-expanded", "true")
      el("budget-input").value = String(budget / 100)
      el("budget-input").focus()
    } else {
      editing = index
      const item = expenses[index]
      el("expense-form").hidden = false
      el("add").setAttribute("aria-expanded", "true")
      el("form-title").textContent = item ? "Edit expense" : "Add expense"
      el("expense-name").value = item ? item.name : ""
      el("expense-amount").value = item ? String(item.cents / 100) : ""
      el("expense-day").value = String(item ? item.day : filteredDay || 1)
      el("expense-category").value = item ? item.category : filteredCategory || "food"
      el("remove").hidden = !item
      el("expense-name").focus()
    }
    window.scrollTo(0, 0)
  }
  function save(note) {
    closeEditor()
    persist()
    render()
    message(note)
  }
  function invalid(input, text) {
    message(text, true)
    input.focus()
  }
  const errorAmount = "Enter an amount from CHF 0.01 to CHF 999’999.99, with up to two decimal places."
  el("budget-form").addEventListener("submit", (event) => {
    event.preventDefault()
    const amount = readAmount(el("budget-input"))
    if (!amount) return invalid(el("budget-input"), errorAmount)
    budget = amount
    save("Budget updated to " + money(budget) + ".")
    el("edit-budget").focus()
  })
  el("expense-form").addEventListener("submit", (event) => {
    event.preventDefault()
    const name = el("expense-name").value.trim()
    if (!name || name.length > 64)
      return invalid(el("expense-name"), "Enter an expense name of up to 64 characters.")
    const cents = readAmount(el("expense-amount"))
    if (!cents) return invalid(el("expense-amount"), errorAmount)
    const item = { name, cents, day: Number(el("expense-day").value), category: el("expense-category").value }
    const adding = editing === -1
    if (adding) expenses.push(item)
    else expenses[editing] = item
    if (filteredDay) filteredDay = item.day
    if (filteredCategory) filteredCategory = item.category
    save(name + (adding ? " added." : " updated."))
    el("add").focus()
  })
  container.addEventListener("click", (event) => {
    const button = event.target.closest("button")
    if (!button) return
    const day = button.getAttribute("data-ins-day")
    const category = button.getAttribute("data-ins-category")
    const edit = button.getAttribute("data-ins-edit")
    if (button.id === "ins-edit-budget") return openEditor("budget")
    if (button.id === "ins-add" || button.id === "ins-empty-add") return openEditor(-1)
    if (edit !== null) return openEditor(Number(edit))
    if (button.hasAttribute("data-ins-close")) {
      const trigger = el("budget-form").hidden ? "add" : "edit-budget"
      closeEditor()
      message("")
      return el(trigger).focus()
    }
    if (button.id === "ins-remove" && editing >= 0) {
      removed = { index: editing, item: expenses.splice(editing, 1)[0] }
      save(removed.item.name + " removed.")
      el("undo").focus()
      return
    }
    if (button.id === "ins-undo" && removed) {
      expenses.splice(removed.index, 0, removed.item)
      removed = null
      save("Expense restored.")
      el("add").focus()
      return
    }
    if (day !== null) filteredDay = filteredDay === Number(day) ? 0 : Number(day)
    else if (category !== null) filteredCategory = filteredCategory === category ? "" : category
    else if (button.id === "ins-clear") {
      filteredCategory = ""
      filteredDay = 0
    } else return
    render()
    const replacement =
      day !== null
        ? '[data-ins-day="' + day + '"]'
        : category !== null
          ? '[data-ins-category="' + category + '"]'
          : "#ins-add"
    const focus = container.querySelector(replacement)
    if (focus) focus.focus()
  })
  window.atlasInsights = { render }
})()
