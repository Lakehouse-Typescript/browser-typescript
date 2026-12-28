import type { View } from "./view.js"

export interface Destination {
  url: URL
  body?: URLSearchParams
}

function formDestination(form: HTMLFormElement, event: SubmitEvent, view: View): Destination | undefined {
  const button = event.submitter
  const method = (button?.getAttribute("formmethod") ?? form.method).toLowerCase()
  if (method === "dialog") return
  const action = button?.getAttribute("formaction") ?? form.action
  const url = new URL(action || view.document.URL, view.document.baseURI)
  const data = new view.dom.window.FormData(form, button)
  const params = new URLSearchParams()
  const crlf = (text: string) => text.replace(/\r\n|\r|\n/g, "\r\n")
  for (const [key, value] of data)
    params.append(crlf(key), crlf(typeof value === "string" ? value : value.name))
  if (method === "post") {
    const encoding = button?.getAttribute("formenctype") ?? form.enctype
    if (encoding.toLowerCase() !== "application/x-www-form-urlencoded")
      throw new Error("POST supports application/x-www-form-urlencoded forms")
    return { url, body: params }
  }
  url.search = params.toString()
  return { url }
}

// Let the DOM perform validation, toggle controls and dispatch the real cancelable
// events. Interpret accepted navigation after application listeners have run.
export function activate(
  view: View,
  element: Element,
  submit = false,
  point?: { x: number; y: number },
): Destination | undefined {
  const window = view.dom.window
  if (element.matches(":disabled")) return
  const anchor = element.closest<HTMLAnchorElement>("a[href],area[href]")
  let follow = false,
    submission: SubmitEvent | undefined
  const button = element.closest<HTMLButtonElement | HTMLInputElement>(
    "button[formnovalidate],input[formnovalidate]",
  )
  const override = button?.form && !button.form.noValidate ? button.form : undefined
  const link = (event: Event) => {
    if (!event.defaultPrevented && anchor) {
      event.preventDefault()
      follow = true
    }
  }
  // Capture the submit event itself. A listener can stop propagation while
  // still allowing its default action, so inspect cancellation after dispatch.
  const capture = (event: Event) => {
    submission = event as SubmitEvent
  }
  window.addEventListener("click", link)
  window.addEventListener("submit", capture, true)
  if (override) override.noValidate = true
  try {
    if (submit) {
      if (!(element instanceof window.HTMLFormElement)) throw new TypeError("Expected a form")
      element.requestSubmit()
    } else {
      const target = element.closest<HTMLElement>("a[href],button,input,select,textarea,[tabindex]")
      target?.focus()
      const rect = view.rect(element, true)
      const accepted = element.dispatchEvent(
        new window.MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: point?.x ?? (rect ? rect.x + rect.width / 2 : 0),
          clientY: point?.y ?? (rect ? rect.y + rect.height / 2 : 0),
          button: 0,
          detail: 1,
        }),
      )
      follow ||= accepted
    }
  } finally {
    window.removeEventListener("click", link)
    window.removeEventListener("submit", capture, true)
    if (override) override.noValidate = false
  }
  if (submission && !submission.defaultPrevented)
    return formDestination(submission.target as HTMLFormElement, submission, view)
  if (follow && anchor && !anchor.hasAttribute("download"))
    return { url: new URL(anchor.href, view.document.baseURI) }
  return undefined
}

export function fill(view: View, el: Element, value: string) {
  const window = view.dom.window
  if (el.matches(":disabled")) throw new Error("Control is disabled")
  if (el instanceof window.HTMLSelectElement) {
    const option = Array.from(el.options).find((o) => o.value === value)
    if (!option || option.disabled || option.closest("optgroup[disabled]"))
      throw new Error("Expected an enabled option with the supplied value")
  } else if (el instanceof window.HTMLTextAreaElement || el instanceof window.HTMLInputElement) {
    if (el.readOnly) throw new Error("Control is read-only")
    if (/^(hidden|file|submit|reset|button|checkbox|radio|image)$/.test(el.type))
      throw new TypeError("Expected an editable field")
  } else throw new TypeError("Expected an input, textarea or select")
  el.focus()
  if (el.value === value && (!(el instanceof window.HTMLSelectElement) || el.selectedOptions.length === 1))
    return
  if (!(el instanceof window.HTMLSelectElement)) {
    const before = new window.InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      data: value,
      inputType: "insertReplacementText",
    })
    if (!el.dispatchEvent(before)) return
  }
  el.value = value
  el.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }))
  el.dispatchEvent(new window.Event("change", { bubbles: true }))
}
