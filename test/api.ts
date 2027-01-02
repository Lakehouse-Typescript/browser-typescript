import {
  Browser,
  Page,
  render,
  renderPDF,
  type PDFOptions,
  type PrintPreviewOptions,
  type PrintPreviewPage,
  type AnimationHandle,
  type TextLayoutOptions,
  type AssetError,
  type BrowserOptions,
  type Cascade,
  type ConsoleMessage,
  type ContentOptions,
  type DeclarationSource,
  type DeclarationTrace,
  type Inspection,
  type InspectOptions,
  type JavaScriptOptions,
  type Link,
  type Navigation,
  type NavigationOptions,
  type PropertyTrace,
  type Rect,
  type Renderer,
  type ResourceOptions,
  type ScreenshotOptions,
  type PixelFrame,
  type ScriptError,
  type SizeTrace,
  type Style,
  type TextMatch,
  type Viewport,
} from "browser-typescript"

const html = `<!doctype html><title>Travel notes</title>
  <style>body {margin:0} main {width:50%;height:48px;background:#c8eff0}</style>
  <main id="tile"><a href="#tile">Read the guide</a></main>`
const viewport: Viewport = { width: 240, height: 120 }
const resources: ResourceOptions = { subresources: "none" }
const javaScript: JavaScriptOptions = { timeoutMs: 1500, memoryLimitBytes: 16 * 1024 * 1024 }
const textLayout: TextLayoutOptions = "native"
const pdf: PDFOptions = { format: "A4", margin: 24, media: "print", fragmentation: true }
export function preview(page: Page): IterableIterator<PrintPreviewPage> {
  const options: PrintPreviewOptions = { ...pdf, pageRanges: "1, 3-5", scale: 0.5 }
  return page.printPreview(options)
}
export async function print(page: Page, source: string): Promise<Uint8Array[]> {
  return Promise.all([page.pdf(pdf), renderPDF(source, { ...pdf, textLayout, canvas: true })])
}
export const advanced: BrowserOptions = {
  advancedRendering: true,
  filters: true,
  fontLoading: true,
  fragmentation: true,
}
export const graphics: BrowserOptions = { graphics: true, compositor: true, svg: true, animations: true }
export function animate(page: Page): AnimationHandle[] {
  const handle: AnimationHandle = page.animate("main", [{ opacity: 0 }, { opacity: 1 }], {
    duration: 1000,
    fill: "both",
  })
  handle.effect.updateTiming({ delay: 100 })
  page.seek(200)
  page.screenshot({ time: page.currentTime })
  return page.getAnimations("main")
}
const renderer: Renderer = "native"
const options: BrowserOptions = { ...resources, viewport, historyLimit: 4, javaScript, renderer, textLayout }
const content: ContentOptions = { url: "https://example.test/travel/" }
const screenshot: ScreenshotOptions = { scale: 2, renderer }
// A screenshot can override the browser’s default renderer.
const browser = new Browser({ ...options, renderer: "skia-typescript" })

try {
  const page: Page = browser.newPage()
  const navigation: Navigation = await page.setContent(html, content)
  const document: Document = page.document
  const tile = document.getElementById("tile")
  if (!tile || page.query("main") !== tile) throw new Error("DOM selection failed")
  const style: Style = page.style(tile)
  const box: Rect | null = page.boundingBox(tile)
  const stack: Element[] = page.hitTestAll(10, 35)
  if (stack[0] !== tile || stack.at(-1) !== document.documentElement) throw new Error("Unexpected hit order")
  const links: Link[] = page.links()
  const matches: TextMatch[] = page.find("Read")
  const errors: readonly AssetError[] = page.errors
  if (style.display !== "block" || !box || matches.length !== 1 || errors.length) {
    throw new Error("Expected a visible block with one matching text run")
  }
  const text = page.text(tile)
  const frame: PixelFrame = page.captureFrame(screenshot)
  if (frame.data.length !== frame.width * frame.height * 4) throw new Error("Invalid RGBA frame")
  const png: Uint8Array = page.screenshot(screenshot)
  const standalone: Uint8Array = await render(html, { ...options, ...content, ...screenshot })
  if (png.length !== standalone.length || !png.every((byte, index) => byte === standalone[index])) {
    throw new Error("The standalone renderer and page screenshot differ")
  }
  const action: NavigationOptions = { signal: new AbortController().signal }
  const clicked: Navigation | null = await page.click("a", action)
  if (clicked?.url !== links[0]?.href || page.back()?.url !== navigation.url) {
    throw new Error("Expected a fragment navigation and return")
  }
  const scripted =
    html +
    `<script>
    console.log("script output")
    document.querySelector("#tile").style.width = "75%"
    document.querySelector("a").textContent = "Updated guide"
  </script>`
  await page.setContent(scripted, content)
  const messages: readonly ConsoleMessage[] = page.consoleMessages
  const scriptErrors: readonly ScriptError[] = page.scriptErrors
  if (scriptErrors.length || messages[0]?.message !== "script output")
    throw new Error("Unexpected script diagnostics")
  const expression =
    'Promise.resolve({title: document.title, width: document.querySelector("#tile").offsetWidth})'
  const evaluated = await page.evaluate<{ title: string; width: number }>(expression)
  const trace: InspectOptions = { properties: ["width", "height"] as const }
  const inspection: Inspection = page.inspect("#tile", trace)
  const cascade: Cascade = inspection.cascade
  const width: PropertyTrace = cascade.width
  const declaration: DeclarationTrace | null = width.winner
  const source: DeclarationSource | undefined = declaration?.source
  const size: SizeTrace | null = inspection.layout.width
  if (
    declaration?.origin !== "inline" ||
    source?.url !== navigation.url ||
    size?.used !== evaluated.width ||
    inspection.paint.visibleRect?.width !== evaluated.width ||
    evaluated.width !== 180
  ) {
    throw new Error("Expected script, cascade and painted width to agree")
  }
  const updatedPng = page.screenshot(screenshot)
  console.log(
    JSON.stringify({
      html,
      viewport,
      navigation,
      box,
      links,
      text,
      png: Array.from(png),
      scripted,
      messages,
      expression,
      evaluated,
      inspection,
      updatedPng: Array.from(updatedPng),
    }),
  )
} finally {
  browser.close()
}
