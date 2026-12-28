import { shadows } from "./paint-style.js"
import { textOverhang } from "./paint-text.js"
import type { Box, TextRun, Viewport } from "./types.js"

export interface Clip {
  left: number
  top: number
  right: number
  bottom: number
}

const clips = (value: string) => /^(auto|hidden|scroll|clip)$/.test(value)

// Evaluate in screen coordinates so that a fixed descendant and its scrolling
// ancestor use the same clip. Padding and rounded clips are tighter at draw time.
export function visibility(viewport: Viewport, scrollX: number, scrollY: number, scale: number) {
  const guard = 2 / scale
  const overflow = new WeakSet<Box>()

  function visible(node: Box | TextRun, clip: Clip, fixed: boolean): boolean {
    const { style } = node
    fixed ||= node.kind === "box" && style.position === "fixed" && !node.fixedToAncestor
    const x = node.x - (fixed ? 0 : scrollX),
      y = node.y - (fixed ? 0 : scrollY)
    const right = x + node.width,
      bottom = y + node.height
    const outsideX = x > clip.right + guard || right < clip.left - guard
    const outsideY = y > clip.bottom + guard || bottom < clip.top - guard
    if (!outsideX && !outsideY) return true

    // Line-height can be zero. Include overhanging glyphs and decorations,
    // and defer fallback fonts, unusual spacing and combining marks to Skia.
    let bleed = guard
    if (node.kind === "text") {
      const size = parseFloat(style["font-size"] || "16px")
      if (!Number.isFinite(size)) return true
      const measured = outsideX || /[^\x20-\x7e]/.test(node.text)
      bleed += Math.max(2 * size + 2, measured ? textOverhang(node) : 0)
      if (
        !Number.isFinite(bleed) ||
        (x <= clip.right + bleed &&
          right >= clip.left - bleed &&
          y <= clip.bottom + bleed &&
          bottom >= clip.top - bleed)
      )
        return true
    } else if (node.element.localName === "select" || overflow.has(node)) return true

    const value = style[node.kind === "text" ? "text-shadow" : "box-shadow"]
    if (value && value !== "none") {
      for (const shadow of shadows(value, style, viewport)) {
        if (shadow.inset) continue
        // Skia's blur reaches beyond the source path. Keep a conservative
        // margin around the shifted and spread shape at every device scale.
        const margin = bleed + Math.max(0, shadow.spread) + 4 * shadow.blur * Math.max(1, scale)
        if (
          y + shadow.y <= clip.bottom + margin &&
          bottom + shadow.y >= clip.top - margin &&
          (node.kind === "text" ||
            (x + shadow.x <= clip.right + margin && right + shadow.x >= clip.left - margin))
        )
          return true
      }
    }
    if (node.kind === "text" || !node.children.length) return false
    if (
      (outsideX && clips(style["overflow-x"] || style.overflow)) ||
      (outsideY && clips(style["overflow-y"] || style.overflow))
    )
      return false
    // An absolutely positioned or overflowing child can be the only visible
    // part of an offscreen parent. Keep its clip and opacity group intact.
    for (const child of node.children) {
      if (visible(child, clip, fixed)) {
        overflow.add(node)
        return true
      }
    }
    return false
  }

  function childClip(box: Box, clip: Clip, fixed: boolean): Clip {
    const cx = clips(box.style["overflow-x"] || box.style.overflow)
    const cy = clips(box.style["overflow-y"] || box.style.overflow)
    if (!cx && !cy) return clip
    const x = box.x - (fixed ? 0 : scrollX),
      y = box.y - (fixed ? 0 : scrollY)
    return {
      left: cx ? Math.max(clip.left, x - guard) : clip.left,
      top: cy ? Math.max(clip.top, y - guard) : clip.top,
      right: cx ? Math.min(clip.right, x + box.width + guard) : clip.right,
      bottom: cy ? Math.min(clip.bottom, y + box.height + guard) : clip.bottom,
    }
  }

  return { visible, childClip }
}
