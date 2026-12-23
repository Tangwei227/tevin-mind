import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ui } from '../state/ui'
import { setPanelInsets, useView } from '../state/view'

const DEFAULT_WIDTH = 320
const WIDTH_KEY = 'mr.outlineWidth'
const INSPECTOR_WIDTH = 328
const GUTTER = 20 // 10px external margin plus 10px clearance on the canvas

function readWidth() {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY))
    if (Number.isFinite(w) && w > 0) return w
  } catch { /* use the default */ }
  return DEFAULT_WIDTH
}

export function useSidebars(left: boolean, right: boolean) {
  const viewport = useView(s => s.w)
  const [preferred, setPreferred] = useState(readWidth)
  const wide = viewport >= 900
  const min = Math.min(224, viewport - GUTTER)
  // Always leave room for the compact editing controls on a wide screen.
  const rightSpace = wide && right ? INSPECTOR_WIDTH + GUTTER : 0
  const available = viewport - rightSpace - GUTTER - (wide ? 300 : 0)
  const max = Math.max(min, Math.min(560, available))
  const width = Math.max(min, Math.min(max, preferred))
  const insetLeft = wide && left ? width + GUTTER : 0
  const insetRight = rightSpace
  const previous = useRef<{ left: boolean; right: boolean } | null>(null)
  useLayoutEffect(() => {
    const old = previous.current
    previous.current = { left, right }
    if (!wide && left && right) {
      if (old?.left && !old.right) ui.setOutline(false)
      else ui.setInspector(false)
    }
    const toggled = old && (old.left !== left || old.right !== right)
    setPanelInsets(insetLeft, insetRight, !old ? 'initial' : toggled ? 'animate' : 'resize')
  }, [left, right, wide, insetLeft, insetRight])

  useLayoutEffect(() => () => {
    previous.current = null
    setPanelInsets(0, 0, 'initial')
  }, [])

  const style = {
    '--outline-width': width + 'px',
    '--inspector-width': INSPECTOR_WIDTH + 'px',
    '--canvas-center': 'calc(50% + ' + (insetLeft - insetRight) / 2 + 'px)',
    '--canvas-width': 'calc(100% - ' + (insetLeft + insetRight + GUTTER) + 'px)',
  } as CSSProperties
  const resize = (value = DEFAULT_WIDTH, persist = true) => {
    const next = Math.max(min, Math.min(max, Math.round(value)))
    setPreferred(next)
    if (persist) {
      try { localStorage.setItem(WIDTH_KEY, String(next)) } catch { /* session only */ }
    }
  }
  return { style, compact: viewport - insetLeft - insetRight < 480, outline: { width, min, max, resize } }
}

export type OutlineSize = ReturnType<typeof useSidebars>['outline']
