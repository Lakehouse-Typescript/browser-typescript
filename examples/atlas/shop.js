;(() => {
  const atlas = window.atlas
  const root = document.querySelector("#shop")
  const $ = (selector) => root.querySelector(selector)
  const all = (selector) => Array.from(root.querySelectorAll(selector))
  const money = (amount) => "CHF " + amount
  const units = (n) => n + (n === 1 ? " item" : " items")
  const limit = 6
  const products = {
    pack: {
      description:
        "A compact pack for a change of layers, lunch and a map. Adjustable chest straps keep the load close on steep descents.",
      spec: "Ember orange · Ripstop nylon · Rain cover included",
      label: "Capacity",
      options: [
        ["18 L", 0],
        ["24 L", 16],
      ],
    },
    flask: {
      description:
        "Double-wall steel keeps water cool on a sunny climb. The loop cap clips to a pack and unscrews for easy filling.",
      spec: "Alpine teal · Stainless steel · Leakproof lid",
      label: "Capacity",
      options: [
        ["650 ml", 0],
        ["1 L", 8],
      ],
    },
    shell: {
      description:
        "A light, packable layer for breezy passes and sudden showers. Cinch the hood and hem when the wind picks up.",
      spec: "Marigold · Unisex fit · Recycled nylon",
      label: "Size",
      options: [
        ["XS", 0],
        ["S", 0],
        ["M", 0],
        ["L", 0],
        ["XL", 0],
      ],
    },
    camera: {
      description:
        "A pocket film camera with a fixed-focus lens and a built-in flash. Add a roll of colour film to get started.",
      spec: "Silver · 35 mm film · Wrist strap included",
      label: "Film",
      options: [
        ["Camera only", 0],
        ["With 36 exposures", 14],
      ],
    },
    cap: {
      description:
        "A soft five-panel cap with a curved peak and a buckle at the back. Fold it into a jacket pocket when the clouds roll in.",
      spec: "Poppy red · Cotton twill · Adjustable strap",
      label: "Fit",
      options: [["One size", 0]],
    },
    binoculars: {
      description:
        "Bring distant peaks and birds into focus. Choose the wider view for walking or extra reach for spotting wildlife.",
      spec: "Moss green · Rubber grip · Case and strap included",
      label: "Magnification",
      options: [
        ["8 × 32", 0],
        ["10 × 32", 22],
      ],
    },
  }
  const groups = { trail: "Trail gear", wear: "Clothing", optics: "Optics" }
  const cards = all(".shop-product")
  for (const card of cards) {
    const product = products[card.dataset.shopId]
    product.name = card.querySelector(".shop-product-title").textContent
    product.price = Number(card.querySelector(".shop-price").dataset.shopPrice)
    product.group = groups[card.dataset.shopGroup]
  }

  let mode = "catalogue",
    category = "all",
    current = "pack",
    option = 0,
    quantity = 1
  let delivery = "collect"
  const stored = atlas.read("shop-bag", [])
  const bag = []
  if (Array.isArray(stored)) {
    for (const row of stored) {
      if (
        !row ||
        typeof row.id !== "string" ||
        !Object.hasOwn(products, row.id) ||
        !Number.isInteger(row.option) ||
        !products[row.id].options[row.option] ||
        !Number.isInteger(row.quantity) ||
        row.quantity < 1
      )
        continue
      const match = bag.find((line) => line.id === row.id && line.option === row.option)
      if (match) match.quantity = Math.min(limit, match.quantity + row.quantity)
      else bag.push({ id: row.id, option: row.option, quantity: Math.min(row.quantity, limit) })
    }
  }
  const count = () => bag.reduce((sum, row) => sum + row.quantity, 0)
  const price = (product, index) => product.price + product.options[index][1]
  const subtotal = () => bag.reduce((sum, row) => sum + price(products[row.id], row.option) * row.quantity, 0)
  const total = () => subtotal() + (mode === "checkout" && delivery === "post" ? 7 : 0)
  function save() {
    atlas.write("shop-bag", bag)
    atlas.bagCount(count())
  }
  function warn(message) {
    const el = $(mode === "detail" ? "#shop-detail-error" : "#shop-bag-error")
    el.textContent = message
    el.hidden = !message
  }
  function detail() {
    const product = products[current]
    $("#shop-group").textContent = product.group
    $("#shop-name").textContent = product.name
    $("#shop-cost").textContent = money(option < 0 ? product.price : price(product, option))
    $("#shop-description").textContent = product.description
    $("#shop-spec").textContent = product.spec
    $("#shop-choice-label").textContent = product.label
    $("#shop-options").innerHTML = product.options
      .map(
        ([label], index) =>
          '<button data-shop-option="' +
          index +
          '" aria-pressed="' +
          (index === option) +
          '">' +
          label +
          "</button>",
      )
      .join("")
    $("#shop-quantity").textContent = String(quantity)
    $("#shop-fewer").disabled = quantity === 1
    $("#shop-bag").hidden = !bag.length
    $("#shop-bag").textContent = "View bag (" + count() + ")"
  }
  function lineHTML(row, index) {
    const product = products[row.id]
    const label = product.options[row.option][0]
    const title = product.name + ", " + label
    const controls =
      mode === "checkout"
        ? ""
        : '<div class="shop-controls"><div class="shop-stepper">' +
          '<button data-shop-minus="' +
          index +
          '" aria-label="Decrease ' +
          title +
          ' quantity"' +
          (row.quantity === 1 ? " disabled" : "") +
          ">−</button>" +
          "<span>" +
          row.quantity +
          "</span>" +
          '<button data-shop-plus="' +
          index +
          '" aria-label="Increase ' +
          title +
          ' quantity">+</button></div>' +
          '<button class="shop-remove" data-shop-remove="' +
          index +
          '" aria-label="Remove ' +
          title +
          '">Remove</button></div>'
    return (
      '<div class="shop-line"><div class="shop-line-head"><span class="shop-line-title">' +
      product.name +
      '</span><span class="shop-price">' +
      money(price(product, row.option) * row.quantity) +
      "</span></div>" +
      '<span class="shop-line-meta">' +
      label +
      " · " +
      (mode === "checkout" ? "Qty " + row.quantity : money(price(product, row.option)) + " each") +
      "</span>" +
      controls +
      "</div>"
    )
  }
  function summary() {
    const checkout = mode === "checkout"
    $("#shop-item-count").textContent = "Subtotal (" + units(count()) + ")"
    $("#shop-subtotal").textContent = money(subtotal())
    $("#shop-delivery").hidden = !checkout
    for (const button of all("[data-shop-delivery]"))
      button.setAttribute("aria-pressed", String(button.dataset.shopDelivery === delivery))
    $("#shop-total").textContent = money(total())
    $("#shop-checkout").hidden = checkout
    $("#shop-confirm").hidden = !checkout
    $("#shop-note").textContent = checkout
      ? "This demo updates your trip budget. No payment or delivery is made."
      : "Free pickup in Interlaken. Postage is CHF 7."
  }
  function draw() {
    const shopping = mode === "catalogue",
      choosing = mode === "detail"
    const review = mode === "checkout",
      ordering = review || mode === "bag"
    $(".shop-head").hidden = choosing || mode === "success"
    $("#shop-title").textContent = shopping ? "Gear shop" : review ? "Checkout" : "Shopping bag"
    $("#shop-kicker").textContent = shopping ? "TRAIL ESSENTIALS" : review ? "REVIEW YOUR ORDER" : "GEAR SHOP"
    $(".shop-filters").hidden = !shopping
    $("#shop-continue").hidden = !ordering || !bag.length
    $("#shop-continue").textContent = review ? "Edit bag" : "Continue shopping"
    $("#shop-back").hidden = !choosing
    $("#shop-main").hidden = mode === "success" || (ordering && !bag.length)
    $("#shop-main").className = choosing
      ? "shop-detail-mode"
      : ordering
        ? "shop-order-mode"
        : "shop-catalogue"
    $("#shop-detail").hidden = !choosing
    $("#shop-order").hidden = !ordering
    $("#shop-empty").hidden = mode !== "bag" || !!bag.length
    $("#shop-success").hidden = mode !== "success"
    $("#shop-detail-error").hidden = true
    $("#shop-bag-error").hidden = true
    for (const button of all("[data-shop-filter]"))
      button.setAttribute("aria-pressed", String(button.dataset.shopFilter === category))
    for (const card of cards) {
      const id = card.dataset.shopId
      card.hidden = shopping
        ? category !== "all" && category !== card.dataset.shopGroup
        : choosing
          ? id !== current
          : !bag.some((row) => row.id === id)
      const lines = card.querySelector(".shop-lines")
      if (!ordering || card.hidden) {
        lines.hidden = true
        if (lines.childElementCount) lines.textContent = ""
      }
      if (card.hidden) continue
      card.querySelector(".shop-open").disabled = !shopping
      for (const el of card.querySelectorAll(".shop-summary,.shop-meta,.shop-sticker,.shop-quick"))
        el.hidden = !shopping
      if (ordering) {
        lines.hidden = false
        lines.innerHTML = bag.map((row, i) => (row.id === id ? lineHTML(row, i) : "")).join("")
      }
    }
    if (choosing) detail()
    if (ordering) summary()
  }
  function show(next) {
    mode = next
    draw()
    const focus = mode === "success" ? "#shop-success h2" : mode === "detail" ? "#shop-name" : "#shop-title"
    $(focus).focus()
    window.scrollTo(0, 0)
  }
  function openBag() {
    delivery = "collect"
    show("bag")
  }
  function pick(id) {
    current = id
    option = id === "shell" ? -1 : 0
    quantity = 1
    show("detail")
  }
  function add(id, choice, amount) {
    if (choice < 0) return warn("Choose a size before adding this jacket.")
    const row = bag.find((item) => item.id === id && item.option === choice)
    if (amount + (row ? row.quantity : 0) > limit) {
      if (mode !== "detail") openBag()
      warn("Only " + limit + " are available in this option. Check the quantity in your bag.")
      return
    }
    if (row) row.quantity += amount
    else bag.push({ id, option: choice, quantity: amount })
    save()
    openBag()
  }
  function change(index, delta) {
    if (mode !== "bag" || !bag[index]) return
    if (delta === 0) bag.splice(index, 1)
    else if (bag[index].quantity + delta > limit)
      return warn("Only " + limit + " are available in this option.")
    else bag[index].quantity = Math.max(1, bag[index].quantity + delta)
    save()
    draw()
    if (!bag.length) $("#shop-empty [data-shop-browse]").focus()
    else {
      const action = delta === 0 ? "remove" : delta > 0 || bag[index].quantity === 1 ? "plus" : "minus"
      const target = Math.min(index, bag.length - 1)
      $("[data-shop-" + action + '="' + target + '"]').focus()
    }
  }
  function confirmOrder() {
    if (mode !== "checkout" || !bag.length) return
    const amount = total(),
      items = count()
    const order = atlas.purchase(amount, items)
    $("#shop-receipt").textContent = "Order #" + order + " · " + units(items) + " · " + money(amount)
    bag.length = 0
    save()
    category = "all"
    show("success")
  }
  root.addEventListener("click", (event) => {
    const button = event.target.closest("button")
    if (!button || button.disabled) return
    const d = button.dataset
    if (d.shopFilter) {
      category = d.shopFilter
      draw()
    } else if (d.shopProduct) pick(d.shopProduct)
    else if (d.shopQuick) {
      if (d.shopQuick === "shell") pick(d.shopQuick)
      else add(d.shopQuick, 0, 1)
    } else if (d.shopOption !== undefined) {
      option = Number(d.shopOption)
      warn("")
      for (const choice of all("[data-shop-option]"))
        choice.setAttribute("aria-pressed", String(choice === button))
      $("#shop-cost").textContent = money(price(products[current], option))
    } else if (d.shopPlus !== undefined) change(Number(d.shopPlus), 1)
    else if (d.shopMinus !== undefined) change(Number(d.shopMinus), -1)
    else if (d.shopRemove !== undefined) change(Number(d.shopRemove), 0)
    else if (d.shopDelivery) {
      delivery = d.shopDelivery
      summary()
    } else if (button.hasAttribute("data-shop-browse")) {
      category = "all"
      show("catalogue")
    } else if (button.id === "shop-more" || button.id === "shop-fewer") {
      if (quantity === limit && button.id === "shop-more")
        return warn("Only " + limit + " are available in this option.")
      quantity += button.id === "shop-more" ? 1 : -1
      $("#shop-quantity").textContent = String(quantity)
      $("#shop-fewer").disabled = quantity === 1
      warn("")
    } else if (button.id === "shop-add") add(current, option, quantity)
    else if (button.id === "shop-back") show("catalogue")
    else if (button.id === "shop-continue") show(mode === "checkout" ? "bag" : "catalogue")
    else if (button.id === "shop-bag") openBag()
    else if (button.id === "shop-checkout" && bag.length) show("checkout")
    else if (button.id === "shop-confirm") confirmOrder()
    else if (button.id === "shop-insights") atlas.go("insights")
  })
  atlas.bagCount(count())
  window.atlasShop = {
    openBag,
    render() {
      mode = "catalogue"
      draw()
    },
  }
})()
