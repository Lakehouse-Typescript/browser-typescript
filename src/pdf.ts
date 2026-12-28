import { createFragmentation, type PageRange } from "./fragmentation.js"
import { visualBox } from "./compositor.js"
import type { View } from "./view.js"
import type { PDFOptions, Viewport } from "./public.js"
import type { Box } from "./types.js"
import { paintTo } from "./paint.js"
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

export async function printPDF(view: View, options: PDFOptions): Promise<Uint8Array> {
  const {
    format = "document",
    margin = 0,
    media = "print",
    background = "white",
    title = view.document.title,
    author,
  } = options
  if (!Number.isFinite(margin) || margin < 0)
    throw new RangeError("Expected a nonnegative PDF margin in points")
  if (media !== "print" && media !== "screen") throw new TypeError("Expected print or screen media")
  const resources = new PDFResources(title, author)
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
      const page = pages.findLastIndex((p) => !p.blank && p.start <= Math.max(point.y, 0))
      if (page < 0) return
      return { page, x: margin + point.x * scale, y: margin + (point.y - pages[page].start) * scale }
    }
    if (/^(https?|mailto|tel):$/.test(url.protocol)) return url.href
    return undefined
  }
  for (const { start, end, blank } of pages) {
    const page = resources.doc.addPage(paper)
    if (blank) continue
    page.save()
    page.translate(margin, margin)
    page.scale(scale, scale)
    const area = {
      width: size.width,
      height: format !== "document" && start === pages.at(-1)!.start ? available : end - start,
    }
    page.clipRect(0, 0, area.width, area.height)
    const ctx = new PDFContext(area, page, resources, destination)
    paintTo(ctx, root, area, { scrollY: start, background, layoutViewport: view.viewport })
    page.restore()
  }
  return resources.doc.save()
}
