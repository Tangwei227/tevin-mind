import { editLink } from './editLink'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, CornerDownLeft, Loader2, RotateCcw, Search, X } from 'lucide-react'
import { useT } from '../i18n'
import { bindShortcut, formatKey, keysFor, resetShortcuts, shortcutKey, useShortcutHint, useShortcuts, type ShortcutId } from '../state/shortcuts'
import { modKey } from '../io/env'
import {
  addChild, addSibling, deleteSelection, duplicateSelection, setConnectFrom, startEdit, toggleCollapse, useDoc,
} from '../state/doc'
import { clearSearch, runSearch, stepSearch, useSearch } from '../state/search'
import { dismissToast, ui, useUi } from '../state/ui'
import { buildCommands, fitCurrent, shortcutCommands } from './commands'
import { expandToLevel } from '../state/doc'

export function Modal({ onClose, children, width = 520, top = '12vh', label }: { onClose: () => void; children: ReactNode; width?: number; top?: string; label: string }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  // While the dialog is open nothing behind it can be reached (keyboard or screen reader): everything outside
  // the dialog's own branch of the page is made inert. Focus moves into the dialog and returns to what opened it.
  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    const opener = document.activeElement as HTMLElement | null
    const inerted: HTMLElement[] = []
    for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
      for (const s of Array.from(n.parentElement?.children ?? []) as HTMLElement[]) {
        if (s === n || s.inert || s.tagName === 'SCRIPT' || s.hasAttribute('data-keep-live')) continue
        s.inert = true
        inerted.push(s)
      }
    }
    const first = el.querySelector<HTMLElement>('[autofocus], input:not([type=hidden]), select, textarea, button, [href]')
    ;(first ?? el).focus({ preventScroll: true })
    return () => {
      for (const s of inerted) s.inert = false
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 fade" style={{ background: 'rgba(8,10,16,0.42)', backdropFilter: 'blur(3px)' }} onMouseDown={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-label={label}
        aria-modal="true"
        className="glass rise absolute left-1/2 overflow-hidden rounded-2xl"
        style={{ top, width: `min(${width}px, calc(100vw - 24px))`, translate: '-50% 0', background: 'var(--panel-solid)', boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Tab and Shift+Tab go round inside the dialog instead of leaving it
          if (e.key !== 'Tab' || !dialogRef.current) return
          const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null)
          if (!items.length) return e.preventDefault()
          const active = document.activeElement
          if (e.shiftKey && (active === items[0] || active === dialogRef.current)) { e.preventDefault(); items[items.length - 1].focus() }
          else if (!e.shiftKey && active === items[items.length - 1]) { e.preventDefault(); items[0].focus() }
        }}
      >
        {children}
      </div>
    </div>
  )
}

export function Toasts() {
  const tr = useT()
  const toasts = useUi((s) => s.toasts)
  return (
    <div data-keep-live className="pointer-events-none fixed bottom-20 left-1/2 z-[70] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="glass rise pointer-events-auto flex items-center gap-3 rounded-xl py-2 pl-4 pr-2 text-[13px]"
          style={{ background: 'var(--panel-solid)', borderColor: t.kind === 'error' ? 'var(--danger)' : undefined }}
        >
          <span style={{ color: t.kind === 'error' ? 'var(--danger)' : undefined }}>{t.text}</span>
          {t.action && (
            <button className="btn primary" style={{ height: 26 }} onClick={() => { t.action!.run(); dismissToast(t.id) }}>
              {t.action.label}
            </button>
          )}
          <button className="btn icon" style={{ width: 26, height: 26 }} aria-label={tr('Dismiss', '关闭通知')} onClick={() => dismissToast(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

// ---------------- command palette ----------------

export function Palette() {
  const open = useUi((s) => s.paletteOpen)
  if (!open) return null
  return <PaletteInner />
}

function PaletteInner() {
  const tr = useT()
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const bindings = useShortcuts()
  const commands = useMemo(buildCommands, [tr, bindings])
  const list = useMemo(() => {
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!tokens.length) return commands
    return commands.filter((c) => {
      const hay = `${c.group} ${c.title} ${c.keywords ?? ''}`.toLowerCase()
      return tokens.every((t) => hay.includes(t))
    })
  }, [q, commands])
  const listRef = useRef<HTMLDivElement>(null)
  const close = () => ui.setPalette(false)
  const run = (idx: number) => {
    const c = list[idx]
    if (!c) return
    close()
    // Clipboard writes must start inside the user gesture in WebKit.
    if (c.id === 'copy-image') c.run()
    else setTimeout(c.run, 0)
  }
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [i, list])

  return (
    <Modal onClose={close} label={tr('Command palette', '命令面板')} width={560}>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search size={17} className="text-muted" />
        <input
          autoFocus
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted"
          placeholder={tr('Type a command, or ? for the shortcut list', '输入命令，或输入 ? 查看快捷键')}
          value={q}
          onChange={(e) => { setQ(e.target.value); setI(0) }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'ArrowDown') { e.preventDefault(); setI((v) => Math.min(list.length - 1, v + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setI((v) => Math.max(0, v - 1)) }
            else if (e.key === 'Enter') { e.preventDefault(); run(i) }
          }}
        />
        <kbd>esc</kbd>
      </div>
      <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
        {list.length === 0 && <div className="px-3 py-8 text-center text-[13px] text-muted">{tr('No matching commands', '没有匹配的命令')}</div>}
        {list.map((c, idx) => (
          <button
            key={c.id}
            data-active={idx === i}
            onMouseMove={() => setI(idx)}
            onClick={() => run(idx)}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[13.5px]"
            style={{ background: idx === i ? 'var(--active)' : 'transparent' }}
          >
            <span className="w-14 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-muted">{c.group}</span>
            <span className="flex-1">{c.title}</span>
            {c.hint && <kbd>{c.hint}</kbd>}
            {idx === i && <CornerDownLeft size={13} className="text-muted" />}
          </button>
        ))}
      </div>
    </Modal>
  )
}

// ---------------- in-map search ----------------

export function SearchBar() {
  const tr = useT()
  const open = useUi((s) => s.searchOpen)
  const { query, hits, index } = useSearch()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) {
      ref.current?.focus()
      ref.current?.select()
    }
  }, [open])
  if (!open) return null
  const close = () => {
    ui.setSearch(false)
    clearSearch()
  }
  return (
    <div className="editor-floating glass rise absolute left-1/2 top-16 z-30 flex w-[min(460px,calc(100vw-24px))] -translate-x-1/2 items-center gap-1 rounded-xl p-1.5 pl-3">
      <Search size={15} className="text-muted" />
      <input
        ref={ref}
        className="h-8 min-w-0 flex-1 bg-transparent px-2 text-[14px] outline-none placeholder:text-muted"
        placeholder={tr('Find in this map…', '在此导图中查找…')}
        value={query}
        onChange={(e) => runSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter') { e.preventDefault(); stepSearch(e.shiftKey ? -1 : 1) }
          else if (e.key === 'Escape') { e.preventDefault(); close() }
        }}
      />
      <span className="text-right text-[12px] tabular-nums text-muted">
        {query.trim() ? (hits.length ? `${index + 1} / ${hits.length}` : tr('No results', '未找到结果')) : ''}
      </span>
      <button className="btn icon" aria-label={tr('Previous result', '上一个结果')} disabled={!hits.length} onClick={() => stepSearch(-1)}><ChevronUp size={16} /></button>
      <button className="btn icon" aria-label={tr('Next result', '下一个结果')} disabled={!hits.length} onClick={() => stepSearch(1)}><ChevronDown size={16} /></button>
      <button className="btn icon" aria-label={tr('Close search', '关闭查找')} onClick={close}><X size={16} /></button>
    </div>
  )
}

// ---------------- context menu ----------------

export interface ContextState {
  x: number
  y: number
  nodeId: string | null
}

export function ContextMenu({ state, onClose }: { state: ContextState | null; onClose: () => void }) {
  const tr = useT()
  const ref = useRef<HTMLDivElement>(null)
  const hint = useShortcutHint()
  const doc = useDoc((s) => s.doc)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  useEffect(() => {
    if (!state) return
    const el = ref.current
    const w = el?.offsetWidth ?? 220
    const h = el?.offsetHeight ?? 300
    setPos({ x: Math.min(state.x, innerWidth - w - 8), y: Math.min(state.y, innerHeight - h - 8) })
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', onClose)
    }
  }, [state, onClose])
  if (!state || !doc) return null
  const node = state.nodeId ? doc.nodes[state.nodeId] : null
  const item = (label: string, run: () => void, opts: { hint?: string; danger?: boolean; disabled?: boolean } = {}) => (
    <button
      key={label}
      className="flex w-full items-center justify-between gap-6 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-hover disabled:opacity-40"
      style={{ color: opts.danger ? 'var(--danger)' : undefined }}
      disabled={opts.disabled}
      onClick={() => { onClose(); run() }}
    >
      {label}
      {opts.hint && <kbd>{opts.hint}</kbd>}
    </button>
  )
  const sep = (k: string) => <div key={k} className="my-1 h-px bg-line" />
  return (
    <div
      ref={ref}
      role="menu"
      className="glass rise fixed z-[60] min-w-[210px] rounded-xl p-1.5"
      style={{ left: pos.x, top: pos.y, background: 'var(--panel-solid)' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {node ? (
        <>
          {item(tr('Edit text', '编辑文本'), () => startEdit(node.id), { hint: hint('edit') })}
          {item(tr('Add child', '添加子节点'), () => addChild(node.id), { hint: hint('child') })}
          {item(tr('Add sibling', '添加同级节点'), () => addSibling(), { hint: hint('sibling') })}
          {sep('a')}
          {item(node.collapsed ? tr('Expand', '展开') : tr('Collapse', '折叠'), () => toggleCollapse([node.id]), { hint: hint('collapse'), disabled: !node.children.length })}
          {item(tr('Duplicate', '创建副本'), duplicateSelection, { hint: hint('dup') })}
          {item(node.link ? tr('Edit link…', '编辑链接…') : tr('Add link…', '添加链接…'), () => void editLink(node.id), { hint: hint('link') })}
          {item(tr('Link to another node…', '连接到其他节点…'), () => setConnectFrom(node.id))}
          {sep('b')}
          {item(tr('Delete', '删除'), deleteSelection, { hint: hint('del'), danger: true, disabled: node.id === doc.root })}
        </>
      ) : (
        <>
          {item(tr('Fit map to screen', '适应屏幕'), () => fitCurrent(), { hint: hint('fit') })}
          {item(tr('Expand all', '全部展开'), () => expandToLevel(null))}
          {item(tr('Collapse to level 1', '折叠到第 1 级'), () => expandToLevel(1))}
          {sep('c')}
          {item(tr('Export…', '导出…'), () => ui.setExport(true), { hint: hint('export') })}
        </>
      )}
    </div>
  )
}

// ---------------- shortcuts ----------------

export function HelpDialog() {
  const open = useUi((s) => s.helpOpen)
  return open ? <ShortcutEditor /> : null
}

function ShortcutEditor() {
  const tr = useT()
  const bindings = useShortcuts()
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<ShortcutId | null>(null)
  const [error, setError] = useState('')
  const commands = shortcutCommands()
  const term = query.trim().toLowerCase()
  const matches = commands.filter(({ title, keywords, id, group }) =>
    [title, keywords, group, ...keysFor(id, bindings).map(formatKey)].join(' ').toLowerCase().includes(term))
  const fixed = [
    [tr('Select neighbour', '选择相邻节点'), '← ↑ → ↓'],
    [tr('Extend selection', '扩展选择'), 'Shift + ← ↑ → ↓'],
    [tr('Copy / cut / paste', '复制、剪切、粘贴'), `${modKey} C / X / V`],
    [tr('Settings', '设置'), `${modKey} ,`],
    [tr('Newline while typing', '输入时换行'), 'Shift Enter'],
    [tr('Finish typing', '完成输入'), 'Esc'],
    [tr('Pan', '平移'), tr('Hand tool / middle mouse / two-finger scroll', '抓手拖动、鼠标中键或双指滚动')],
    [tr('Zoom', '缩放'), tr('Scroll wheel / pinch', '滚轮或双指捏合')],
    [tr('Select a range in outline order', '按大纲顺序连续选择'), tr('Shift + click', 'Shift + 点选')],
    [tr('Toggle individual nodes', '跳选或取消单个节点'), tr(`${modKey} + click`, `${modKey} + 点选`)],
    [tr('Box selection', '框选'), tr('Select tool / Shift-drag', '使用箭头工具或按住 Shift 拖动')],
    [tr('Re-parent', '更换父节点'), tr('Drag a node onto another', '拖动节点到另一个节点上')],
  ].filter(([title, keys]) => (title + ' ' + keys).toLowerCase().includes(term))

  const listen = (id: ShortcutId | null) => {
    setError('')
    setRecording(id)
  }
  const assign = (id: ShortcutId, key?: string) => {
    const conflict = bindShortcut(id, key)
    if (!conflict) return listen(null)
    if (conflict === 'reserved') return setError(tr('This key is reserved or unsupported. Try another.', '该按键已保留或不受支持，请换一个。'))
    const owner = commands.find((c) => c.id === conflict)?.title
    setError(tr(`Already used by “${owner}”. Choose another shortcut.`, `“${owner}”已使用此快捷键，请换一个。`))
  }
  const close = () => ui.setHelp(false)
  const label = tr('Keyboard shortcuts', '键盘快捷键')
  return (
    <Modal onClose={() => recording ? listen(null) : close()} label={label} width={620} top="7vh">
      <div className="flex max-h-[86vh] flex-col">
        <div className="flex items-center gap-2 px-4 pt-3">
          <h2 className="mr-auto text-[15px] font-semibold">{label}</h2>
          <button className="btn" disabled={!Object.keys(bindings).length} onClick={() => { resetShortcuts(); listen(null) }}>
            <RotateCcw size={14} /> {tr('Reset all', '全部重置')}
          </button>
          <button className="btn icon" aria-label={tr('Close', '关闭')} onClick={close}><X size={16} /></button>
        </div>
        <div className="relative mx-4 mt-3">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input className="field" type="search" autoFocus style={{ paddingLeft: 34 }} value={query}
            aria-label={tr('Search shortcuts', '搜索快捷键')} placeholder={tr('Find an action or shortcut…', '搜索操作或快捷键…')}
            onChange={(e) => { setQuery(e.target.value); setError('') }} />
        </div>
        <div className="border-b border-line px-4 py-2 text-[12px] text-muted" aria-live="polite">
          {error ? <span role="alert" style={{ color: 'var(--danger)' }}>{error}</span>
            : recording ? tr('Press a new shortcut. Press Esc to cancel.', '按下新的快捷键，按 Esc 取消。')
              : tr('Click a shortcut to change it. Changes apply to all maps on this device.', '点击快捷键即可修改，更改适用于此设备上的所有导图。')}
        </div>
        <div className="min-h-0 overflow-y-auto px-3 pb-3">
          {!matches.length && !fixed.length && <p className="py-8 text-center text-[13px] text-muted">{tr('No matching shortcuts', '没有匹配的快捷键')}</p>}
          {matches.map(({ id, title, group }, index) => (
            <div key={id}>
              {matches[index - 1]?.group !== group && <h3 className="label px-2 pb-1 pt-4">{group}</h3>}
              <div className="flex min-h-10 items-center gap-2 rounded-lg pl-2 text-[13px] hover:bg-hover">
                <span className="mr-auto">{title}</span>
                <button
                  className={`btn shrink-0 ${recording === id ? 'on' : 'bordered'}`}
                  aria-pressed={recording === id}
                  aria-label={tr(`Change shortcut for ${title}`, `修改“${title}”的快捷键`)}
                  onClick={(e) => {
                    // WebKit doesn't always focus a button when it is clicked.
                    e.currentTarget.focus({ preventScroll: true })
                    listen(recording === id ? null : id)
                  }}
                  onBlur={() => { if (recording === id) listen(null) }}
                  onKeyDown={(e) => {
                    if (recording !== id) return
                    e.stopPropagation()
                    e.preventDefault()
                    if (e.repeat || ['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return
                    const key = shortcutKey(e.nativeEvent)
                    if (key) assign(id, key)
                  }}
                >
                  {recording === id ? tr('Press keys…', '请按键…') : keysFor(id, bindings).map(formatKey).join(' / ')}
                </button>
                <button className="btn icon shrink-0" style={{ visibility: bindings[id] ? 'visible' : 'hidden' }}
                  aria-label={tr(`Reset shortcut for ${title}`, `重置“${title}”的快捷键`)}
                  title={tr('Reset shortcut', '重置快捷键')} disabled={!bindings[id]} onClick={() => assign(id)}>
                  <RotateCcw size={14} />
                </button>
              </div>
            </div>
          ))}
          {!!fixed.length && <h3 className="label px-2 pb-1 pt-4">{tr('Fixed keys and gestures', '固定按键与手势')}</h3>}
          {fixed.map(([title, keys]) => (
            <div key={title} className="flex min-h-9 items-center justify-between gap-3 px-2 text-[13px]">
              <span>{title}</span><span className="text-right text-muted">{keys}</span>
            </div>
          ))}
        </div>
        <div className="border-t border-line px-5 py-3 text-[12px] text-muted">
          {tr('To open this list again, press', '在导图中按')} <kbd>{commands.find((c) => c.id === 'help')?.hint}</kbd> {tr('on the map.', '再次查看此列表。')}
        </div>
      </div>
    </Modal>
  )
}

/** Asks for text (`askPrompt`). With a `submit` function it stays open and busy until the work is done. */
export function PromptDialog() {
  const req = useUi((s) => s.prompt)
  if (!req) return null
  return <PromptForm key={req.title} req={req} />
}

function PromptForm({ req }: { req: NonNullable<ReturnType<typeof useUi.getState>['prompt']> }) {
  const tr = useT()
  const [value, setValue] = useState(req.initial ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [seconds, setSeconds] = useState(0)
  const cancelled = useRef(false)
  useEffect(() => {
    if (startedAt === null) return
    setSeconds(0)
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => clearInterval(t)
  }, [startedAt])
  // the dialog can go away while the work runs (cancel, or another prompt): never set state after that
  useEffect(() => {
    cancelled.current = false // React runs effects twice in development: the first cleanup must not count as a cancel
    return () => { cancelled.current = true }
  }, [])

  const cancel = () => {
    cancelled.current = true
    req.resolve(null)
  }
  const send = async () => {
    const text = value.trim()
    if ((!text && !req.allowEmpty) || busy) return
    if (!req.submit) return req.resolve(text)
    setBusy(true)
    setError('')
    setStatus('')
    setStartedAt(Date.now())
    let problem: string | void
    try {
      problem = await req.submit(text, { cancelled: () => cancelled.current, status: (s) => { if (!cancelled.current) setStatus(s) } })
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e)
    }
    if (cancelled.current) return
    setStartedAt(null)
    if (problem) {
      setBusy(false)
      setError(problem)
    } else req.resolve(text)
  }
  const field = { className: 'field w-full', 'aria-label': req.title, placeholder: req.placeholder, value, disabled: busy, autoFocus: true, dir: 'auto' as const }
  return (
    <Modal onClose={cancel} label={req.title} width={req.multiline ? 560 : 420} top="18vh">
      <form className="p-5" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <h2 className="text-[15px] font-semibold">{req.title}</h2>
        {req.body && <p className="mb-3 mt-1.5 text-[13px] text-muted">{req.body}</p>}
        {req.multiline ? (
          <textarea {...field} data-prose rows={7} style={{ resize: 'vertical', minHeight: 120, paddingTop: 8, paddingBottom: 8, height: 'auto' }}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send() } }} />
        ) : (
          <input {...field} onChange={(e) => setValue(e.target.value)} />
        )}
        {error && <p role="alert" className="mt-2.5 text-[12.5px]" style={{ color: 'var(--danger)' }}>{error}</p>}
        <div className="mt-4 flex items-center justify-end gap-2">
          {req.multiline && !busy && <span className="mr-auto text-[12px] text-muted"><kbd>{modKey}</kbd> <kbd>Enter</kbd> {tr('to send', '发送')}</span>}
          {busy && (
            <span className="mr-auto flex min-w-0 items-center gap-2 text-[12.5px] text-muted" role="status" aria-live="polite">
              <Loader2 size={14} className="shrink-0 animate-spin text-accent" />
              <span className="truncate">{status || tr('Working…', '处理中…')}</span>
              <span className="shrink-0 tabular-nums">{seconds} {tr('s', '秒')}</span>
            </span>
          )}
          <button type="button" className="btn bordered" onClick={cancel}>{tr('Cancel', '取消')}</button>
          <button type="submit" className="btn primary" disabled={busy || (!req.allowEmpty && !value.trim())}>
            {req.confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function ConfirmDialog() {
  const tr = useT()
  const req = useUi((s) => s.confirm)
  if (!req) return null
  return (
    <Modal onClose={() => req.resolve(false)} label={req.title} width={420} top="26vh">
      <form className="p-5" onSubmit={(e) => { e.preventDefault(); req.resolve(true) }}>
        <h2 className="text-[15px] font-semibold">{req.title}</h2>
        {req.body && <p className="mt-1.5 text-[13px] text-muted">{req.body}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn bordered" onClick={() => req.resolve(false)}>{tr('Cancel', '取消')}</button>
          <button autoFocus type="submit" className={`btn ${req.danger ? '' : 'primary'}`} style={req.danger ? { background: 'var(--danger)', color: '#fff' } : undefined}>{req.confirmLabel}</button>
        </div>
      </form>
    </Modal>
  )
}
