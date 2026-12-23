import { isTask } from '../core/tasks'
import { useT } from '../i18n'
import type { OutlineSize } from './useSidebars'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, ExternalLink, X } from 'lucide-react'
import * as T from '../core/tree'
import { parseOutlineRow, pasteOutlineRows, setOutlineRow } from '../core/outlineEdit'
import { openExternal } from '../io/files'
import { matchShortcut, useShortcutHint } from '../state/shortcuts'
import { copyMapImage } from './copyMapImage'
import { editLink } from './editLink'
import { commit, redo, select, selectRange, toggleCollapse, toggleSelect, undo, useDoc, useRenderDoc } from '../state/doc'
import { ui } from '../state/ui'

const ROW = 30
const OVERSCAN = 14

/**
 * The map as an indented list. Typing here edits the same nodes as the canvas (they stay in step).
 * Rows are windowed, so a map with thousands of ideas stays smooth.
 */
export function Outline({ size }: { size: OutlineSize }) {
  const tr = useT()
  const hint = useShortcutHint()
  const doc = useRenderDoc()!
  const selection = useDoc((s) => s.selection)
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(600)
  const pendingFocus = useRef<string | null>(null)

  const rows = useMemo(() => {
    const out: { id: string; depth: number }[] = []
    const walk = (id: string, depth: number) => {
      out.push({ id, depth })
      const n = doc.nodes[id]
      if (n && !n.collapsed) for (const c of n.children) walk(c, depth + 1)
    }
    walk(doc.root, 0)
    for (const f of T.floatIds(doc)) walk(f, 0)
    return out
  }, [doc])
  const index = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows])
  const primary = selection[selection.length - 1]

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    setHeight(el.clientHeight)
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // keep the row of the selected node in view (when the selection came from the canvas)
  useEffect(() => {
    const el = scroller.current
    const i = primary ? index.get(primary) : undefined
    if (!el || i === undefined) return
    const top = i * ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight
  }, [primary, index])

  // after Enter / Tab etc. the row of a node may mount later: focus it when it appears
  useEffect(() => {
    const id = pendingFocus.current
    if (!id) return
    const input = scroller.current?.querySelector<HTMLInputElement>(`input[data-row="${id}"]`)
    if (input) {
      input.focus()
      pendingFocus.current = null
    }
  })

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN)
  const visible = rows.slice(first, last)
  const focusIndex = (i: number) => {
    const r = rows[Math.max(0, Math.min(i, rows.length - 1))]
    if (!r) return
    pendingFocus.current = r.id
    const el = scroller.current
    if (el) {
      const top = (index.get(r.id) ?? 0) * ROW
      if (top < el.scrollTop) el.scrollTop = top
      else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight
    }
    const input = el?.querySelector<HTMLInputElement>(`input[data-row="${r.id}"]`)
    if (input) {
      input.focus()
      pendingFocus.current = null
    } else setScrollTop(scroller.current?.scrollTop ?? 0)
  }

  const updateRow = (id: string, input: HTMLInputElement, composing = false) => {
    const value = input.value
    const row = composing ? { text: value } : parseOutlineRow(value)
    const cursor = input.selectionStart ?? value.length
    commit(d => setOutlineRow(d.nodes[id], row), { coalesce: `outline:${id}` })
    if (row.text !== value) {
      // Keep the caret by the typed prefix even when the node already had text.
      const pos = row.link ? row.text.length : Math.max(0, cursor - (value.length - row.text.length))
      queueMicrotask(() => {
        if (input === document.activeElement && input.value === row.text) input.setSelectionRange(pos, pos)
      })
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, id: string, i: number) => {
    e.stopPropagation() // the canvas shortcuts must not fire while typing here
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.metaKey || e.ctrlKey || /^F\d+$/.test(e.key)) {
      // Structural edits and Markdown conversions share one undo history with the canvas.
      const action = matchShortcut(e.nativeEvent)
      switch (action) {
        case 'collapse': if (!e.repeat) toggleCollapse([id]); break
        case 'link': void editLink(id); break
        case 'outline': ui.toggleOutline(); break
        case 'inspector': ui.toggleInspector(); break
        case 'palette': ui.setPalette(true); break
        case 'copy-image': if (!e.repeat) void copyMapImage(); break
        case 'undo': undo(); break
        case 'redo': redo(); break
        default: return
      }
      e.preventDefault()
      return
    }
    const input = e.currentTarget
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0
    const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length
    if (atStart && doc.nodes[id].done !== undefined && e.key === ' ') {
      // The space in a typed "[] task" belongs to the marker, not the label.
      e.preventDefault()
    } else if (atStart && e.key === 'Backspace' && doc.nodes[id].done !== undefined && !doc.nodes[id].due) {
      e.preventDefault()
      commit(d => { delete d.nodes[id].done })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      let nid = ''
      commit((d) => {
        nid = id === doc.root ? T.addChild(d, id) : T.addSibling(d, id, e.shiftKey)
      })
      pendingFocus.current = nid
      select([nid])
    } else if (e.key === 'Tab') {
      e.preventDefault()
      commit((d) => void (e.shiftKey ? T.outdentNode(d, id) : T.indentNode(d, id)))
      pendingFocus.current = id
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      commit((d) => void T.reorderNode(d, id, e.key === 'ArrowUp' ? -1 : 1))
      pendingFocus.current = id
    } else if (e.key === 'ArrowUp' && !e.altKey) {
      e.preventDefault()
      focusIndex(i - 1)
    } else if (e.key === 'ArrowDown' && !e.altKey) {
      e.preventDefault()
      focusIndex(i + 1)
    } else if (e.key === 'Backspace' && input.value === '' && id !== doc.root && !doc.nodes[id].children.length) {
      e.preventDefault()
      commit((d) => void T.removeNodes(d, [id]))
      focusIndex(i - 1)
    } else if (e.key === 'ArrowLeft' && atStart && e.metaKey === false && doc.nodes[id].children.length && !doc.nodes[id].collapsed && e.altKey === false && e.shiftKey) {
      e.preventDefault()
      toggleCollapse([id])
    } else if (e.key === 'ArrowRight' && atEnd && e.shiftKey && doc.nodes[id].collapsed) {
      e.preventDefault()
      toggleCollapse([id])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      input.blur()
    }
  }

  return (
    <aside aria-label={tr('Outline', '大纲')} className="glass editor-sidebar outline-panel">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div className="label">{tr('Outline', '大纲')}</div>
        <span className="mr-auto ml-2 text-[11.5px] tabular-nums text-muted">{rows.length}</span>
        <button className="btn icon" style={{ width: 26, height: 26 }} aria-label={tr('Close outline', '关闭大纲')} onClick={() => ui.setOutline(false)}><X size={15} /></button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto mr-1.5" onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} role="tree" aria-multiselectable="true" tabIndex={-1} data-testid="outline-scroll">
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {visible.map((r, k) => {
            const i = first + k
            const n = doc.nodes[r.id]
            if (!n) return null
            const lines = n.text.split('\n')
            const selected = selection.includes(r.id)
            return (
              <div
                key={r.id}
                role="treeitem"
                aria-level={r.depth + 1}
                aria-expanded={n.children.length ? !n.collapsed : undefined}
                aria-selected={selected}
                data-outline-row={r.id}
                data-selected={selected ? 'true' : undefined}
                onMouseDown={e => {
                  const target = e.target as Element
                  if (e.button !== 0 || target.closest('button, input[type=checkbox]')) return
                  if (!(e.shiftKey || e.metaKey || e.ctrlKey) && target.closest('input')) return
                  // Do not let focusing this input immediately replace the multiple selection.
                  e.preventDefault()
                  scroller.current?.focus({ preventScroll: true })
                  if (e.shiftKey) selectRange(r.id)
                  else if (e.metaKey || e.ctrlKey) toggleSelect(r.id)
                  else select([r.id])
                }}
                className={`absolute left-0 right-0 flex items-center gap-1 pr-2 ${selected ? 'bg-hover' : ''}`}
                style={{ top: i * ROW, height: ROW, paddingLeft: Math.min(8 + r.depth * 16, size.width - 120) }}
              >
                {n.children.length ? (
                  <button className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted hover:text-ink" aria-label={n.collapsed ? tr('Expand', '展开') : tr('Collapse', '折叠')} onClick={() => toggleCollapse([r.id])}>
                    {n.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                ) : (
                  <span className="h-5 w-5 shrink-0" aria-hidden />
                )}
                {isTask(n) && (
                  <input type="checkbox" className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--accent)]"
                    aria-label={tr('Task', '任务') + ' ' + lines[0]} checked={!!n.done}
                    onChange={e => commit(d => { d.nodes[r.id].done = e.target.checked })} />
                )}
                <input
                  data-row={r.id}
                  className="h-[26px] min-w-0 flex-1 text-ellipsis rounded-md bg-transparent px-1.5 text-[13px] outline-none focus:bg-[var(--panel-solid)] focus:ring-1 focus:ring-[var(--accent)]"
                  style={{ fontWeight: r.depth === 0 ? 650 : 450, textDecoration: n.done ? 'line-through' : undefined }}
                  dir="auto"
                  spellCheck
                  value={lines[0]}
                  title={lines.length > 1 ? tr('This idea has more lines. Edit them on the map.', '节点包含多行文字，请在画布中编辑。') : lines[0]}
                  placeholder={tr('New idea', '新想法')}
                  onFocus={() => {
                    if (!(selection.length === 1 && selection[0] === r.id)) select([r.id])
                  }}
                  onChange={e => updateRow(r.id, e.currentTarget, (e.nativeEvent as InputEvent).isComposing)}
                  onCompositionEnd={e => updateRow(r.id, e.currentTarget)}
                  onPaste={e => {
                    const text = e.clipboardData.getData('text/plain')
                    if (!/[\r\n]/.test(text.trim())) return
                    e.preventDefault()
                    const input = e.currentTarget
                    const replace = input.selectionStart === 0 && input.selectionEnd === input.value.length
                    commit(d => pasteOutlineRows(d, r.id, text, replace, doc.root))
                  }}
                  onKeyDown={(e) => onKeyDown(e, r.id, i)}
                />
                {n.link && (
                  <button className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted hover:text-accent"
                    title={n.link} aria-label={tr('Open', '打开') + ' ' + n.link} onClick={() => void openExternal(n.link!)}>
                    <ExternalLink size={13} />
                  </button>
                )}
                {lines.length > 1 && <span className="shrink-0 text-[11px] text-muted" aria-hidden>⏎</span>}
              </div>
            )
          })}
        </div>
      </div>
      <div className="border-t border-line px-3 py-2 text-[11px] leading-relaxed text-muted">
        <p>{tr('Enter add · Tab indent · ⇧Tab outdent', 'Enter 新建 · Tab 缩进 · ⇧Tab 反缩进')}</p>
        <p>{hint('collapse')} {tr('fold / unfold · Alt ↑↓ move', '折叠或展开 · Alt ↑↓ 移动')}</p>
        <details className="mt-1">
          <summary className="cursor-pointer font-medium hover:text-ink">{tr('Markdown shortcuts', 'Markdown 语法')}</summary>
          <p>{tr('[] task · [x] completed · [text](https://…)', '[] 任务 · [x] 已完成 · [文字](https://…)')}</p>
          <p>{tr('Paste headings, nested lists and > notes. Select the whole title to replace it, or paste to add children.', '粘贴标题、嵌套列表和 > 备注。选中整行时替换标题，否则添加为子节点。')}</p>
        </details>
      </div>
      <ResizeHandle {...size} />
    </aside>
  )
}

function ResizeHandle({ width, min, max, resize }: OutlineSize) {
  const tr = useT()
  const drag = useRef<{ start: number; width: number } | null>(null)
  return (
    <div
      className="outline-handle"
      role="separator"
      aria-label={tr('Resize outline', '调整大纲宽度')}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      title={tr('Drag to resize · Double-click to reset', '拖动调整宽度，双击恢复默认值')}
      tabIndex={0}
      onDoubleClick={() => resize()}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return
        drag.current = { start: e.clientX, width }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
          resize(drag.current.width + e.clientX - drag.current.start, false)
        }
      }}
      onPointerUp={e => {
        if (!drag.current || !e.isPrimary) return
        resize(drag.current.width + e.clientX - drag.current.start)
        drag.current = null
      }}
      onLostPointerCapture={() => {
        if (drag.current) resize(drag.current.width, false)
        drag.current = null
      }}
      onKeyDown={e => {
        const step = e.shiftKey ? 40 : 10
        const keys: Record<string, number> = { ArrowLeft: width - step, ArrowRight: width + step, Home: min, End: max }
        if (!(e.key in keys) && e.key !== 'Enter') return
        e.preventDefault()
        e.stopPropagation()
        resize(keys[e.key])
      }}
    />
  )
}
