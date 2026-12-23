import { isTask } from './tasks'
import type { FontId, MindNode } from './types'

export const FONT_FAMILY =
  '"Inter Variable", "Vazirmatn Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif'

/** Font stacks for the per-map font setting. All of them end in a Persian-capable face, so mixed text still renders. */
const STACKS: Record<FontId, string> = {
  inter: FONT_FAMILY,
  vazirmatn: '"Vazirmatn Variable", "Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif',
  serif: 'Georgia, "Times New Roman", "Vazirmatn Variable", "Noto Naskh Arabic", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Vazirmatn Variable", "Noto Sans Arabic", monospace',
}

export const FONT_CHOICES: { id: FontId; name: string }[] = [
  { id: 'inter', name: 'Inter (default)' },
  { id: 'vazirmatn', name: 'Vazirmatn (Persian first)' },
  { id: 'serif', name: 'Serif' },
  { id: 'mono', name: 'Monospace' },
]

export function fontStack(id?: FontId): string {
  return (id && STACKS[id]) || FONT_FAMILY
}

let ctx: CanvasRenderingContext2D | null | undefined
function getCtx(): CanvasRenderingContext2D | null {
  if (ctx !== undefined) return ctx
  try {
    ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
  } catch {
    ctx = null
  }
  return ctx
}

const widthCache = new Map<string, number>()

/** Call after web fonts finish loading so cached widths are re-measured. */
export function resetMeasureCache() {
  widthCache.clear()
  wrapCache.clear()
}

export function textWidth(s: string, font: string): number {
  const key = font + '|' + s
  const hit = widthCache.get(key)
  if (hit !== undefined) return hit
  const c = getCtx()
  let w: number
  if (c) {
    c.font = font
    w = c.measureText(s).width
  } else {
    const size = Number(/(\d+)px/.exec(font)?.[1] ?? 14)
    w = s.length * size * 0.56
  }
  if (widthCache.size > 20000) widthCache.clear()
  widthCache.set(key, w)
  return w
}

export interface Wrapped {
  lines: string[]
  width: number
}

const wrapCache = new Map<string, Wrapped>()

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** Emit full lines of an oversized word, leaving the last line available to the next word. */
function breakWord(word: string, font: string, maxWidth: number, lines: string[]): string {
  const text = word.trimEnd()
  const chars = graphemes ? Array.from(graphemes.segment(text), part => part.segment) : Array.from(text)
  let start = 0
  while (start < chars.length) {
    const remaining = chars.length - start
    const prefix = (length: number) => chars.slice(start, start + length).join('')
    // Grow a local search window, then bisect it. Never measure the entire remaining
    // suffix on every line. Even an oversized single grapheme must make progress.
    let low = 1
    let high = Math.min(remaining, 2)
    while (high < remaining && textWidth(prefix(high), font) <= maxWidth) {
      low = high
      high = Math.min(remaining, high * 2)
    }
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (textWidth(prefix(mid), font) <= maxWidth) low = mid
      else high = mid - 1
    }
    if (low === remaining) break
    lines.push(prefix(low))
    start += low
  }
  return chars.slice(start).join('') + word.slice(text.length)
}

/** Greedy word wrap that also breaks over-long words. Explicit "\n" always breaks. */
export function wrapText(text: string, font: string, maxWidth: number): Wrapped {
  const key = font + '|' + maxWidth + '|' + text
  const hit = wrapCache.get(key)
  if (hit) return hit
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.match(/\S+\s*|\s+/g) ?? []) {
      const candidate = line + word
      if (textWidth(candidate.trimEnd(), font) <= maxWidth) {
        line = candidate
        continue
      }
      if (line) lines.push(line.trimEnd())
      line = textWidth(word.trimEnd(), font) > maxWidth ? breakWord(word, font, maxWidth, lines) : word
    }
    lines.push(line.trimEnd())
  }
  const width = lines.reduce((max, line) => Math.max(max, textWidth(line, font)), 0)
  const res = { lines, width }
  if (wrapCache.size > 5000) wrapCache.clear()
  wrapCache.set(key, res)
  return res
}

export const PLACEHOLDER = 'New idea'

export interface NodeMetrics {
  w: number
  h: number
  lines: string[]
  font: string
  fontSize: number
  fontWeight: number
  lineH: number
  padX: number
  padY: number
  iconW: number
  badgeW: number
  imgW: number
  imgH: number
  /** Font family stack used to measure and draw this node. */
  family: string
}

const STYLE_BY_DEPTH = [
  { size: 20, weight: 700, padX: 22, padY: 13, minW: 120, maxText: 320 },
  { size: 16, weight: 600, padX: 16, padY: 9, minW: 72, maxText: 260 },
  { size: 14, weight: 500, padX: 12, padY: 7, minW: 48, maxText: 260 },
]

export function depthStyle(depth: number) {
  return STYLE_BY_DEPTH[Math.min(depth, 2)]
}

export function badgeCount(n: MindNode): number {
  return (n.notes?.trim() ? 1 : 0) + (n.link ? 1 : 0) + (isTask(n) ? 1 : 0) + (n.checklist?.length ? 1 : 0) + (n.tags?.length ? 1 : 0) + (n.mapLink ? 1 : 0)
}

/** `textOverride` lets the editor measure the live draft while typing. */
export function measureNode(n: MindNode, depth: number, textOverride?: string, family: string = FONT_FAMILY): NodeMetrics {
  const st = depthStyle(depth)
  const font = `${st.weight} ${st.size}px ${family}`
  const lineH = Math.round(st.size * 1.4)
  const padX = n.shape === 'plain' ? Math.min(st.padX, 6) : st.padX
  const iconW = n.icon ? st.size + 8 : 0
  const badges = badgeCount(n)
  const badgeW = badges ? badges * 18 + 4 : 0
  const raw = textOverride ?? n.text
  const text = raw === '' ? PLACEHOLDER : raw
  const wrapped = wrapText(text, font, st.maxText)
  let w = Math.max(st.minW, Math.ceil(wrapped.width) + iconW + badgeW + padX * 2 + 2)
  let imgW = 0
  let imgH = 0
  if (n.image) {
    imgW = Math.min(n.image.w, 220)
    imgH = Math.round((imgW * n.image.h) / n.image.w)
    if (imgH > 200) {
      imgH = 200
      imgW = Math.round((imgH * n.image.w) / n.image.h)
    }
    w = Math.max(w, imgW + padX * 2)
  }
  const h = wrapped.lines.length * lineH + st.padY * 2 + (imgH ? imgH + 8 : 0)
  return { w, h, lines: wrapped.lines, font, fontSize: st.size, fontWeight: st.weight, lineH, padX, padY: st.padY, iconW, badgeW, imgW, imgH, family }
}
