export interface JavaScriptOptions {
  /** Wall-clock limit for each script, evaluation or event turn, in milliseconds. */
  timeoutMs?: number
  /** Maximum QuickJS heap size in bytes per live document. */
  memoryLimitBytes?: number
}

export interface ScriptSource {
  url: string
  code: string
}

export interface ScriptError {
  url: string
  message: string
  stack?: string
}

export interface ConsoleMessage {
  level: "log" | "info" | "warn" | "error" | "debug"
  message: string
}

export function scriptOptions(
  options?: boolean | JavaScriptOptions,
): Required<JavaScriptOptions> | undefined {
  if (options === undefined || options === false) return
  if (options !== true && (!options || typeof options !== "object" || Array.isArray(options)))
    throw new TypeError("Expected javaScript to be a boolean or an options object")
  const { timeoutMs = 1000, memoryLimitBytes = 32 * 1024 * 1024 } = options === true ? {} : options
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 0x7fffffff)
    throw new RangeError("Expected timeoutMs from 1 to 2147483647")
  if (
    !Number.isSafeInteger(memoryLimitBytes) ||
    memoryLimitBytes < 1024 * 1024 ||
    memoryLimitBytes > 0x7fffffff
  )
    throw new RangeError("Expected memoryLimitBytes from 1 MiB to 2147483647 bytes")
  return { timeoutMs, memoryLimitBytes }
}

export function classicScript(element: Element) {
  const type = element.getAttribute("type")?.trim().toLowerCase()
  return (
    element.namespaceURI === "http://www.w3.org/1999/xhtml" &&
    (!type || /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type))
  )
}
