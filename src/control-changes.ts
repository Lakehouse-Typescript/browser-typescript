// Adopted elements retain their original prototype. Route writes to the document
// that currently owns the element, even after a move between two open pages.
const documents = new WeakMap<Document, { invalidate: () => void; activation: number }>()

export function installControlTracking(window: Window, invalidate: () => void): void {
  const realm = window.document.defaultView!
  const local = { invalidate, activation: 0 }
  documents.set(window.document, local)

  function tracking(receiver: unknown) {
    const node =
      receiver instanceof realm.RadioNodeList || receiver instanceof realm.HTMLOptionsCollection
        ? receiver.item(0)
        : receiver
    const document = node instanceof realm.Node ? node.ownerDocument : null
    return document ? (documents.get(document) ?? local) : local
  }

  // Keep the DOM's actual Web IDL conversions, brand checks, exception behavior,
  // getters and descriptor flags. A proxy also retains each method's name and arity.
  function watch(proto: object, keys: string[], compare = false) {
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, key)
      if (!descriptor?.configurable) continue
      const slot = descriptor.set ? "set" : "value"
      const original = descriptor[slot]
      if (typeof original !== "function") continue
      const read = compare && descriptor.get
      const wrapped = new Proxy(original, {
        apply(target, receiver, args) {
          const previous = read && Reflect.apply(read, receiver, [])
          const result = Reflect.apply(target, receiver, args)
          if (!read || previous !== Reflect.apply(read, receiver, [])) {
            if (!(receiver instanceof realm.Node) || receiver.isConnected) tracking(receiver).invalidate()
          }
          return result
        },
      })
      Object.defineProperty(proto, key, { ...descriptor, [slot]: wrapped })
    }
  }

  // Reflected defaults and option insertion already produce mutation records.
  // A select's value can stay the same while the set of selected options changes.
  const input = realm.HTMLInputElement.prototype
  const textarea = realm.HTMLTextAreaElement.prototype
  watch(input, ["value", "indeterminate"], true)
  watch(input, ["checked", "files", "valueAsDate", "valueAsNumber", "stepUp", "stepDown", "setRangeText"])
  watch(textarea, ["value"], true)
  watch(textarea, ["setRangeText"])
  watch(realm.HTMLSelectElement.prototype, ["value", "selectedIndex"])
  watch(realm.HTMLOptionsCollection.prototype, ["selectedIndex"])
  watch(realm.HTMLOptionElement.prototype, ["selected"])
  watch(realm.RadioNodeList.prototype, ["value"])
  for (const type of [
    realm.HTMLInputElement,
    realm.HTMLTextAreaElement,
    realm.HTMLSelectElement,
    realm.HTMLButtonElement,
    realm.HTMLFieldSetElement,
    realm.HTMLObjectElement,
    realm.HTMLOutputElement,
  ])
    watch(type.prototype, ["setCustomValidity"])

  // Checkboxes and radios toggle before click listeners run, then roll back on
  // cancellation. Form reset restores defaults after reset listeners finish.
  // Invalidate on both sides of dispatch, including host calls to click()/reset().
  function begin(event: Event) {
    if (event.type === "click") {
      const control = event.target as HTMLInputElement | null
      if (control?.localName !== "input" || (control.type !== "checkbox" && control.type !== "radio")) return
    }
    local.activation++
    invalidate()
  }
  for (const event of ["click", "reset", "submit", "invalid"]) window.addEventListener(event, begin, true)
  function afterActivation(proto: object, key: string) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key)!
    const value = new Proxy(descriptor.value, {
      apply(target, receiver, args) {
        const active = tracking(receiver)
        const before = active.activation
        try {
          return Reflect.apply(target, receiver, args)
        } finally {
          if (before !== active.activation) active.invalidate()
        }
      },
    })
    Object.defineProperty(proto, key, { ...descriptor, value })
  }
  afterActivation(realm.EventTarget.prototype, "dispatchEvent")
  afterActivation(realm.HTMLElement.prototype, "click")
  afterActivation(realm.HTMLFormElement.prototype, "reset")
  afterActivation(realm.HTMLFormElement.prototype, "requestSubmit")
}
