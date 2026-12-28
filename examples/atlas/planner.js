;(() => {
  const $ = (selector) => document.querySelector(selector)
  const all = (selector) => Array.from(document.querySelectorAll(selector))
  const places = window.atlasPlaces
  const byId = (id) => places.find((p) => p.id === id)
  const cache = Object.create(null)
  function read(key, fallback) {
    if (key in cache) return cache[key]
    try {
      const saved = localStorage.getItem("field-atlas/v1/" + key)
      if (saved !== null) return (cache[key] = JSON.parse(saved))
    } catch {}
    return fallback
  }
  function write(key, value) {
    cache[key] = value
    try {
      localStorage.setItem("field-atlas/v1/" + key, JSON.stringify(value))
    } catch {}
  }
  const seed = [
    { id: "lake", day: 1 },
    { id: "first", day: 2 },
    { id: "brienz", day: 3 },
  ]
  const saved = read("stops", seed)
  const stops = Array.isArray(saved)
    ? saved.filter(
        (s, i) =>
          s && byId(s.id) && [1, 2, 3].includes(s.day) && saved.findIndex((v) => v?.id === s.id) === i,
      )
    : seed
  const orders = read("orders", [])
  const purchases = Array.isArray(orders)
    ? orders.filter((o) => o && Number.isFinite(o.total) && o.total > 0 && [1, 2, 3].includes(o.day))
    : []
  let category = "All",
    focusDay = 1,
    view = "plan",
    current = null,
    opener = null,
    zoom = 1,
    route = true,
    timer
  function trip() {
    return {
      stops: stops.map((s) => ({ ...byId(s.id), day: s.day })).sort((a, b) => a.day - b.day),
      purchases: purchases.slice(),
    }
  }
  function notify(text) {
    const bar = $("#notice")
    clearTimeout(timer)
    bar.textContent = text
    bar.hidden = false
    timer = setTimeout(() => {
      bar.hidden = true
    }, 2200)
  }
  const minutes = (n) => (n >= 60 ? Math.floor(n / 60) + "h " : "") + (n % 60 ? (n % 60) + " min" : "")
  const price = (n) => (n ? "CHF " + n : "Free")
  function renderTrip() {
    const { stops: items } = trip()
    const total = items.reduce((sum, item) => sum + item.cost, 0)
    const count = items.length + " stop" + (items.length === 1 ? "" : "s")
    $("#trip-count").textContent = String(items.length)
    $("#stops-count").textContent = count
    $("#stops-value").textContent = "CHF " + total + " for activities"
    $(".schedule-summary").textContent = "3 days · " + count + " · CHF " + total + " for activities"
    const path = items.map(({ x, y }, i) => (i ? "L" : "M") + x * 6 + " " + y * 5.1).join(" ") || "M0 0"
    $("#route-base").setAttribute("d", path)
    $("#route-stroke").setAttribute("d", path)
    $("#route-art").style.display = route && items.length > 1 ? "block" : "none"
    $("#route-toggle").disabled = items.length < 2
    $("#route-toggle").setAttribute("aria-pressed", String(route && items.length > 1))
    for (const p of places) {
      const i = items.findIndex((s) => s.id === p.id)
      const pin = $("#pin-" + p.id)
      pin.classList.toggle("on-trip", i >= 0)
      pin.querySelector("b").textContent = String(i + 1)
      const btn = $('[data-save="' + p.id + '"]')
      btn.setAttribute("aria-pressed", String(i >= 0))
      btn.setAttribute(
        "aria-label",
        i >= 0 ? "Remove " + p.name + " from trip" : "Save " + p.name + " to day " + focusDay,
      )
    }
    let print =
      '<header><div class="kicker">FIELD ATLAS &nbsp; / &nbsp; SWITZERLAND</div><h1>Bernese Oberland</h1><p>3 days · ' +
      count +
      " · CHF " +
      total +
      " for activities</p></header>"
    for (const day of [1, 2, 3]) {
      const here = items.filter((item) => item.day === day)
      const cost = here.reduce((sum, item) => sum + item.cost, 0)
      const duration = here.reduce((sum, item) => sum + item.minutes, 0)
      const text = here.length ? minutes(duration).trim() + " · CHF " + cost : "Open for ideas"
      $("#day-meta-" + day).textContent = text
      $("#day-" + day).innerHTML = here
        .map(
          (p) =>
            `<div class="stop"><button class="stop-name" data-place="${p.id}">${p.name}</button><p class="stop-info">${minutes(p.minutes)} · ${price(p.cost)}</p><div class="stop-flex"><button data-place="${p.id}" aria-label="Change day for ${p.name}">Change day</button><button class="remove" data-remove="${p.id}" aria-label="Remove ${p.name}">Remove</button></div></div>`,
        )
        .join("")
      print +=
        "<section><h2>Day " +
        day +
        " &nbsp; / &nbsp; " +
        text +
        "</h2>" +
        here
          .map(
            (p) =>
              `<article><b>${p.name}</b> · ${p.area} · ${minutes(p.minutes)} · ${price(p.cost)}<p>${p.description}</p></article>`,
          )
          .join("") +
        "</section>"
    }
    $("#print").innerHTML =
      print + "<footer>Field Atlas · Sample itinerary and prices in Swiss francs</footer>"
  }
  function filter() {
    const normalize = (s) =>
      s
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
    const query = normalize($("#search").value).trim()
    const free = $("#free").checked,
      short = $("#short").checked
    let n = 0
    for (const p of places) {
      const show =
        (category === "All" || p.category === category) &&
        normalize(p.name + " " + p.area + " " + p.category).includes(query) &&
        (!free || !p.cost) &&
        (!short || p.minutes <= 120)
      $("#card-" + p.id).hidden = !show
      $("#pin-" + p.id).hidden = !show
      if (show) n++
    }
    for (const btn of all("[data-category]"))
      btn.setAttribute("aria-pressed", String(category === btn.dataset.category))
    $("#no-hits").hidden = !!n
    $("#filter-toggle span").textContent =
      free || short ? "Filters (" + (Number(free) + Number(short)) + ")" : "Filters"
    $("#route-art").style.display = route && stops.length > 1 && n === places.length ? "block" : "none"
    $("#route-toggle").hidden = n !== places.length
    $(".map-frame").hidden = !n
  }
  function reset() {
    category = "All"
    $("#search").value = ""
    $("#free").checked = $("#short").checked = false
    filter()
  }
  function closeDetail() {
    $("#place-detail").hidden = true
    current = null
    if (opener && typeof opener.focus === "function") opener.focus({ preventScroll: true })
  }
  function selectDay(day) {
    focusDay = day
    for (const btn of all("[data-day]"))
      btn.setAttribute("aria-pressed", String(day === Number(btn.dataset.day)))
    const prior = stops.find((s) => s.id === current)
    $("#assign").textContent = prior
      ? prior.day === day
        ? "Done"
        : "Move to day " + day
      : "Add to day " + day
    $("#drop").hidden = !prior
  }
  function show(id, button) {
    opener = button
    current = id
    for (const p of places) $("#details-" + p.id).hidden = p.id !== id
    selectDay(stops.find((s) => s.id === id)?.day || focusDay)
    $("#place-detail").hidden = false
    $("#notice").hidden = true
    if (typeof $("#dismiss").focus === "function") $("#dismiss").focus({ preventScroll: true })
  }
  function save(id, remove) {
    const index = stops.findIndex((s) => s.id === id)
    const day = focusDay
    if (index >= 0 && stops[index].day === day && !remove) return
    if (index >= 0) stops.splice(index, 1)
    if (!remove) stops.push({ id, day })
    write("stops", stops)
    renderTrip()
    filter()
    notify(byId(id).name + (remove ? " removed" : " saved to day " + day))
  }
  function go(next) {
    if (!["trip", "plan", "shop", "insights"].includes(next)) return
    view = next
    closeDetail()
    opener = null
    $("#notice").hidden = true
    for (const section of all(".view")) section.hidden = section.id !== next
    for (const btn of all(".mast [data-view]")) {
      if (btn.dataset.view === next && btn.className !== "brand") btn.setAttribute("aria-current", "page")
      else btn.removeAttribute("aria-current")
    }
    if (next === "shop") window.atlasShop.render()
    if (next === "insights") window.atlasInsights.render()
    if (next === "trip") renderTrip()
    if (next === "plan") filter()
    window.scrollTo(0, 0)
  }
  let panX = 0,
    panY = 0
  function pan(x, y) {
    // Percentages keep the same part of the map in view after a resize.
    const limit = (zoom - 1) * 50
    panX = Math.max(-limit, Math.min(limit, x))
    panY = Math.max(-limit, Math.min(limit, y))
    $("#map-world").style.transform = "translate(" + panX + "%," + panY + "%) scale(" + zoom + ")"
  }
  function setZoom(level) {
    zoom = Math.min(1.6, Math.max(1, Math.round(level * 10) / 10))
    const world = $("#map-world")
    world.classList.toggle("zoomed", zoom > 1)
    world.setAttribute("tabindex", zoom > 1 ? "0" : "-1")
    pan(panX, panY)
    $("#closer").disabled = zoom >= 1.6
    $("#farther").disabled = zoom <= 1
  }
  function start() {
    renderTrip()
    go("plan")
    setZoom(1)
    $("#search").addEventListener("input", filter)
    $("#free").addEventListener("change", filter)
    $("#short").addEventListener("change", filter)
    $("#filter-toggle").onclick = () => {
      const list = $("#filters")
      list.hidden = !list.hidden
      $("#filter-toggle").setAttribute("aria-expanded", String(!list.hidden))
    }
    $("#list-map").onclick = () => {
      const visible = $(".explorer").classList.toggle("show-map")
      $("#list-map span").textContent = visible ? "List" : "Map"
      $("#list-map").setAttribute("aria-pressed", String(visible))
    }
    const world = $("#map-world")
    let drag
    world.addEventListener("pointerdown", (e) => {
      if (zoom === 1 || e.button !== 0 || e.target.closest("button")) return
      const frame = $(".map-frame").getBoundingClientRect()
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: panX, dy: panY, frame }
      world.setPointerCapture?.(e.pointerId)
    })
    world.addEventListener("pointermove", (e) => {
      if (!drag || drag.id !== e.pointerId) return
      pan(
        drag.dx + (100 * (e.clientX - drag.x)) / drag.frame.width,
        drag.dy + (100 * (e.clientY - drag.y)) / drag.frame.height,
      )
    })
    for (const type of ["lostpointercapture", "pointerup", "pointercancel"])
      world.addEventListener(type, () => {
        drag = null
      })
    world.addEventListener("keydown", (e) => {
      if (zoom === 1) return
      const step = { ArrowLeft: [6, 0], ArrowRight: [-6, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key]
      if (step) {
        e.preventDefault()
        pan(panX + step[0], panY + step[1])
      }
    })
    $("#closer").onclick = () => setZoom(zoom + 0.2)
    $("#farther").onclick = () => setZoom(zoom - 0.2)
    $("#route-toggle").onclick = () => {
      route = !route
      renderTrip()
      filter()
    }
    $("#bag").onclick = () => {
      go("shop")
      window.atlasShop.openBag()
    }
    $("#dismiss").onclick = closeDetail
    $("#place-detail").onclick = (e) => {
      if (e.target === $("#place-detail")) closeDetail()
    }
    $("#assign").onclick = () => {
      const id = current
      closeDetail()
      save(id, false)
    }
    $("#drop").onclick = () => {
      const id = current
      closeDetail()
      save(id, true)
    }
    $("#print-trip").onclick = () => {
      if (typeof window.print === "function") window.print()
      else notify("Itinerary ready for PDF export")
    }
    document.addEventListener("keydown", (event) => {
      if (!current) return
      if (event.key === "Escape") closeDetail()
      if (event.key === "Tab" && typeof document.activeElement?.focus === "function") {
        const last = $("#drop").hidden ? $("#assign") : $("#drop")
        const edge = event.shiftKey ? $("#dismiss") : last
        if (document.activeElement === edge) {
          event.preventDefault()
          ;(event.shiftKey ? last : $("#dismiss")).focus()
        }
      }
    })
    document.addEventListener("click", (e) => {
      const button = e.target.closest("button")
      if (!button || button.disabled) return
      const d = button.dataset
      if (d.view) go(d.view)
      else if (d.category) {
        category = d.category
        filter()
      } else if (button.hasAttribute("data-reset")) reset()
      else if (d.place) show(d.place, button)
      else if (d.day) selectDay(Number(d.day))
      else if (d.save)
        save(
          d.save,
          stops.some((s) => s.id === d.save),
        )
      else if (d.remove) save(d.remove, true)
      else if (d.add) {
        focusDay = Number(d.add)
        reset()
        go("plan")
        notify("Choose a stop for day " + focusDay)
      }
    })
    for (const card of all(".place")) {
      const pin = $("#pin-" + card.id.slice(5))
      card.addEventListener("mouseenter", () => pin.classList.add("is-near"))
      card.addEventListener("mouseleave", () => pin.classList.remove("is-near"))
    }
  }
  window.atlas = {
    go,
    read,
    write,
    trip,
    start,
    bagCount(n) {
      $("#bag-count").textContent = String(n)
      $("#bag-count").hidden = !n
      $("#bag").setAttribute("aria-label", "Open shopping bag, " + n + " items")
    },
    purchase(total, items) {
      const id = String(purchases.length + 1).padStart(3, "0")
      purchases.push({ id, total, items, day: 1 })
      write("orders", purchases)
      if (view === "insights") window.atlasInsights.render()
      return id
    },
  }
})()
