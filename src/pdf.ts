import { createFragmentation, type PageRange } from "./fragmentation.js"
import { visualBox } from "./compositor.js"
import type { View } from "./view.js"
import type { PDFOptions, PrintPreviewOptions, PrintPreviewPage, Viewport } from "./public.js"
import type { Box } from "./types.js"
import { paint, paintTo } from "./paint.js"
import { PDFContext, PDFResources } from "./pdf-context.js"

const formats = {
  A4: { width: (210 * 72) / 25.4, height: (297 * 72) / 25.4 },
  Letter: { width: 612, height: 792 },
}

function pageRanges(root: Box, height: number, limit: number) {
  const keep: { top: number; bottom: number }[] = []
  const forced: number[] = []
  function visit(box: Box) {
    if (box.style.display === "none" || (box.style.position === "fixed" && !box.fixedToAncestor)) return
    const s = box.style
    const rect = visualBox(box)
    if (/^(page|always)$/.test(s["break-before"] ?? s["page-break-before"])) forced.push(rect.y)
    if (/^(page|always)$/.test(s["break-after"] ?? s["page-break-after"])) forced.push(rect.y + rect.height)
    if (
      box.image ||
      box.element.localName === "canvas" ||
      /^avoid/.test(s["break-inside"] ?? s["page-break-inside"])
    )
      keep.push({ top: rect.y, bottom: rect.y + rect.height })
    for (const item of box.children) {
      if (item.kind === "box") visit(item)
      else {
        const line = visualBox(item)
        keep.push({ top: line.y, bottom: line.y + line.height })
      }
    }
  }
  visit(root)
  forced.sort((a, b) => a - b)
  keep.sort((a, b) => a.top - b.top)
  const pages: { start: number; end: number }[] = []
  let start = 0,
    nextForced = 0,
    nextBlock = 0
  while (start < height - 0.00001) {
    if (pages.length === 1000) throw new RangeError("PDF exceeds 1000 pages")
    let end = Math.min(height, start + limit)
    while (nextForced < forced.length && forced[nextForced] <= start + 0.00001) nextForced++
    const cut = forced[nextForced]
    if (cut < end - 0.00001) end = cut
    else if (end < height - 0.00001) {
      // Moving the cut up can intersect another protected line or box.
      while (nextBlock < keep.length && keep[nextBlock].top < end) nextBlock++
      for (let i = nextBlock - 1; i >= 0; i--) {
        const { top, bottom } = keep[i]
        if (top <= start + 0.00001) break
        if (top < end && bottom > end + 0.00001 && bottom - top <= limit) end = top
      }
    }
    pages.push({ start, end })
    start = end
  }
  return pages
}

// Record interval endpoints once, even for overlapping or repeated ranges.
function selectedSheets(ranges: string | undefined, count: number) {
  if (ranges !== undefined && typeof ranges !== "string")
    throw new TypeError("Expected pageRanges as a string")
  const changes = new Int32Array(count + 1)
  for (const token of ranges?.trim() ? ranges.split(",") : ["1-"]) {
    const match = /^(?:(\d+)|(\d*)\s*-\s*(\d*))$/.exec(token.trim())
    if (!match || !(match[1] || match[2] || match[3]))
      throw new RangeError("Expected page numbers or ranges such as 1, 3-5, 8-")
    const start = Number(match[1] || match[2] || 1)
    const end = Number(match[1] || match[3] || Math.max(count, start))
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start)
      throw new RangeError("Expected positive page numbers in ascending ranges")
    if (start > count) continue
    changes[start - 1]++
    changes[Math.min(count, end)]--
  }
  const selected: number[] = []
  for (let i = 0, active = 0; i < count; i++) {
    active += changes[i]
    if (active > 0) selected.push(i)
  }
  if (!selected.length) throw new RangeError("Page ranges select no sheets")
  return selected
}

function printLayout(view: View, options: PDFOptions) {
  const { format = "document", margin = 0, media = "print", background = "white" } = options
  if (!Number.isFinite(margin) || margin < 0)
    throw new RangeError("Expected a nonnegative PDF margin in points")
  if (media !== "print" && media !== "screen") throw new TypeError("Expected print or screen media")
  const fragmentation =
    options.fragmentation === false
      ? undefined
      : options.fragmentation
        ? (view.fragmentation ?? createFragmentation())
        : view.fragmentation
  const state = view.forMedia(media, fragmentation ?? null)
  const { root, size } = state
  const paper: Viewport =
    format === "document"
      ? { width: size.width * 0.75 + 2 * margin, height: size.height * 0.75 + 2 * margin }
      : typeof format === "string"
        ? formats[format]
        : format
  if (!paper || ![paper.width, paper.height].every((n) => Number.isFinite(n) && n > 2 * margin && n <= 14400))
    throw new RangeError("Expected PDF dimensions up to 14,400 points with space inside the margins")
  const scale = (paper.width - 2 * margin) / size.width
  const available = (paper.height - 2 * margin) / scale
  const pages: PageRange[] =
    format === "document"
      ? [{ start: 0, end: size.height }]
      : (fragmentation?.pages(root, Math.max(1, state.contentHeight), available) ??
        pageRanges(root, Math.max(1, state.contentHeight), available))
  const selected = selectedSheets(options.pageRanges, pages.length)
  function area(index: number) {
    const { start, end } = pages[index]
    return {
      width: size.width,
      height: format !== "document" && index === pages.length - 1 ? available : end - start,
    }
  }
  return { state, paper, margin, scale, background, pages, selected, area }
}

export function previewSheets(view: View, options: PrintPreviewOptions): IterableIterator<PrintPreviewPage> {
  const { state, paper, margin, scale, background, pages, selected, area } = printLayout(view, options)
  const { renderer, scale: resolution = 1 } = options
  if (!Number.isFinite(resolution) || resolution <= 0)
    throw new RangeError("Expected a positive preview scale")
  const layoutViewport = view.viewport
  const sheet = { width: paper.width / scale, height: paper.height / scale, margin: margin / scale }
  function* images() {
    for (const index of selected) {
      const { start, blank } = pages[index]
      const png = paint(
        state.root,
        area(index),
        {
          scrollY: start,
          background,
          layoutViewport,
          renderer,
          scale: ((scale * 96) / 72) * resolution,
        },
        { ...sheet, blank },
      )
      yield { pageNumber: index + 1, pageCount: pages.length, png }
    }
  }
  return images()
}

export async function printPDF(view: View, options: PDFOptions): Promise<Uint8Array> {
  const { state, paper, margin, scale, background, pages, selected, area } = printLayout(view, options)
  const resources = new PDFResources(options.title ?? view.document.title, options.author)
  const outputIndex = new Map(selected.map((index, position) => [index, position]))
  const here = new URL(view.document.URL)
  function destination(href: string) {
    let url: URL
    try {
      url = new URL(href, here)
    } catch {
      return
    }
    if (url.hash && url.href.split("#")[0] === here.href.split("#")[0]) {
      let name = url.hash.slice(1)
      try {
        name = decodeURIComponent(name)
      } catch {
        /* Preserve literal percent signs. */
      }
      const el = view.document.getElementById(name) ?? view.document.getElementsByName(name)[0]
      const box = el && state.boxes.get(el)?.[0]
      if (!box) return
      const point = visualBox(box)
      // Find the target in the original pagination before mapping into the
      // export. A link to an omitted sheet must never land on its neighbor.
      let low = 0,
        high = pages.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (pages[mid].start <= Math.max(point.y, 0)) low = mid + 1
        else high = mid
      }
      let index = low - 1
      while (index >= 0 && pages[index].blank) index--
      const page = outputIndex.get(index)
      if (page === undefined) return
      return { page, x: margin + point.x * scale, y: margin + (point.y - pages[index].start) * scale }
    }
    if (/^(https?|mailto|tel):$/.test(url.protocol)) return url.href
    return undefined
  }
  for (const index of selected) {
    const { start, blank } = pages[index]
    const page = resources.doc.addPage(paper)
    if (blank) continue
    page.save()
    page.translate(margin, margin)
    page.scale(scale, scale)
    const clip = area(index)
    page.clipRect(0, 0, clip.width, clip.height)
    const ctx = new PDFContext(clip, page, resources, destination)
    paintTo(ctx, state.root, clip, { scrollY: start, background, layoutViewport: view.viewport })
    page.restore()
  }
  return resources.doc.save()
}
