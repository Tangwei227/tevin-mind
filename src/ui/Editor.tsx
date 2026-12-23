import { useT } from '../i18n'
import { useShortcutHint } from '../state/shortcuts'
import { useSidebars } from './useSidebars'
import { useCallback, useEffect, type ReactNode, useRef, useState } from 'react'
import {
  ArrowLeft, Check, CloudOff, Download, Loader2, Maximize, Minus, Moon, PanelLeft, PanelRight, Plus, Redo2, Search, Sun, Monitor,
  Command, ChevronDown, Ellipsis, Settings2, Undo2, CornerDownRight, Hand, MousePointer2, ListTree, Link2, X,
} from 'lucide-react'
import { resetMeasureCache } from '../core/measure'
import { plainTitle } from '../core/tree'
import * as T from '../core/tree'
import { isMac, isTauri, modKey } from '../io/env'
import { readImage } from '../io/files'
import { store } from '../io/storage'
import {
  addChild, addSibling, closeDoc, commit, layoutNow, openDoc, redo, setConnectFrom, undo, useDoc, useRenderDoc,
} from '../state/doc'
import { emit } from '../plugins/host'
import { flushSave } from '../state/persist'
import { refreshLibrary, useLibrary } from '../state/library'
import { clearSearch, focusNode } from '../state/search'
import { cycleTheme, toast, ui, useUi } from '../state/ui'
import { revealBox, setView, useView, zoomBy } from '../state/view'
import { Canvas } from './Canvas'
import { fitCurrent, goHome, setLayout, resetZoom, LAYOUTS } from './commands'
import { ExportDialog } from './ExportDialog'
import { useEditorHotkeys } from './hotkeys'
import { Inspector } from './Inspector'
import { usePresent } from '../state/present'
import { A11yLive } from './A11yLive'
import { ComparePicker, CompareView } from './Compare'
import { HistoryPanel } from './History'
import { FocusBar } from './FocusBar'
import { Outline } from './Outline'
import { Presentation } from './Presentation'
import { Minimap } from './Minimap'
import { StatusSlot } from './StatusSlot'
import { TagFilter } from './TagFilter'
import { Tour } from './Tour'
import { ContextMenu, Palette, SearchBar, type ContextState } from './Overlays'

type Phase = 'loading' | 'ready' | 'missing' | 'error'

export function Editor({ id }: { id: string }) {
  const tr = useT()
  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState('')
  const restore = useRef<{ x: number; y: number; k: number } | null>(null)

  useEffect(() => {
    let alive = true
    let opened = false
    setPhase('loading')
    ui.setTagFilter([])
    store
      .load(id)
      .then(async (doc) => {
        if (!alive) return
        if (!doc) return setPhase('missing')
        openDoc(doc)
        const pend = useUi.getState().pendingSelect
        if (pend && pend.mapId === id) {
          useUi.setState({ pendingSelect: null })
          if (doc.nodes[pend.nodeId]) setTimeout(() => focusNode(pend.nodeId), 60)
        }
        if (!useLibrary.getState().loaded) void refreshLibrary() // for the map picker and link checks
        try {
          const saved = JSON.parse(localStorage.getItem(`mr.view.${id}`) ?? 'null')
          restore.current = saved && Number.isFinite(saved.k) ? saved : null
        } catch {
          restore.current = null
        }
        if (document.fonts?.ready) {
          void document.fonts.ready.then(() => {
            // text widths measured before the web font loaded are stale
            resetMeasureCache()
            layoutNow()
          })
        }
        opened = true
        setPhase('ready')
        emit('doc:opened', { id })
      })
      .catch((e) => {
        if (!alive) return
        setError(e instanceof Error ? e.message : String(e))
        setPhase('error')
      })
    // A script's font (e.g. Persian) loads on first use; re-measure once it arrives.
    const onFont = () => {
      resetMeasureCache()
      const s = useDoc.getState()
      if (s.doc) layoutNow()
    }
    document.fonts?.addEventListener('loadingdone', onFont)
    return () => {
      document.fonts?.removeEventListener('loadingdone', onFont)
      alive = false
      if (!opened) return
      const v = useView.getState()
      try {
        localStorage.setItem(`mr.view.${id}`, JSON.stringify({ x: v.x, y: v.y, k: v.k }))
      } catch { /* ignore */ }
      emit('doc:closed', { id })
      void flushSave().finally(closeDoc)
    }
  }, [id])

  if (phase === 'loading') return <div className="grid h-full place-items-center"><Loader2 className="animate-spin text-muted" /></div>
  if (phase !== 'ready')
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <h1 className="text-lg font-semibold">{phase === 'missing' ? tr('This map no longer exists', '此导图已不存在') : tr('Could not open this map', '无法打开此导图')}</h1>
          {error && <p className="mt-1 text-[13px] text-muted">{error}</p>}
          <button className="btn primary mt-4" onClick={() => void goHome()}><ArrowLeft size={15} /> {tr('Back to all maps', '返回全部导图')}</button>
        </div>
      </div>
    )
  return <Workspace restore={restore.current} />
}

function Workspace({ restore }: { restore: { x: number; y: number; k: number } | null }) {
  useEditorHotkeys()
  const presenting = usePresent((s) => s.active)
  const outlineOpen = useUi((s) => s.outlineOpen) && !presenting
  const searchOpen = useUi(s => s.searchOpen)
  const panelOpen = useUi((s) => s.inspectorOpen) && !presenting
  const tr = useT()
  const { style, outline, compact } = useSidebars(outlineOpen, panelOpen)
  // Canvas (a child) has measured the viewport by the time this effect runs.
  useEffect(() => {
    if (restore) setView(restore)
    else fitCurrent(false)
  }, [restore])
  const doc = useRenderDoc()!
  const layout = useDoc((s) => s.layout)!
  const connectFrom = useDoc((s) => s.connectFrom)
  const editingId = useDoc((s) => s.editingId)
  const [menu, setMenu] = useState<ContextState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const wrapRef = useRef<HTMLDivElement>(null)

  // keep the node being edited on screen
  useEffect(() => {
    if (!editingId) return
    const t = setTimeout(() => {
      const b = useDoc.getState().layout?.boxes[editingId]
      if (b) revealBox(b)
    }, 60)
    return () => clearTimeout(t)
  }, [editingId])

  const onDrop = async (e: React.DragEvent) => {
    const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'))
    if (!file) return
    e.preventDefault()
    const target = (e.target as HTMLElement).closest('[data-node-id]') as HTMLElement | null
    const nodeId = target?.dataset.nodeId ?? useDoc.getState().selection[0]
    if (!nodeId) return toast(tr('Select a node first, then drop the image', '请先选择节点，再拖入图片'), 'info')
    try {
      const img = await readImage(file)
      commit((d) => T.setNodeImage(d, nodeId, img))
    } catch (err) {
      toast(err instanceof Error ? err.message : tr('Could not add the image', '无法添加图片'), 'error')
    }
  }

  return (
    <div ref={wrapRef} style={style} data-searching={searchOpen} className="relative h-full overflow-hidden" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <Canvas doc={doc} layout={layout} onContext={setMenu} />
      {!presenting && (
        <>
          <TopBar />
          {!searchOpen && <FocusBar />}
          {!outlineOpen && <Minimap doc={doc} layout={layout} />}
          <Dock compact={compact} />
          <SearchBar />
          {!connectFrom && !searchOpen && <Tour />}
        </>
      )}
      <Presentation />
      <A11yLive />
      {connectFrom && (
        <div className="editor-floating glass rise absolute left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-3 rounded-xl py-2 pl-4 pr-2 text-[13px]">
          <Link2 size={15} className="text-accent" />
          {tr('Click another idea to link it to ', '点击其他节点，连接到')}“{doc.nodes[connectFrom]?.text || tr('New idea', '新想法')}”
          <button className="btn" style={{ height: 26 }} onClick={() => setConnectFrom(null)}><X size={14} /> {tr('Cancel', '取消')}</button>
        </div>
      )}
      <Sidebar open={outlineOpen}><Outline size={outline} /></Sidebar>
      <Sidebar open={panelOpen}><Inspector onClose={() => ui.setInspector(false)} /></Sidebar>
      <ContextMenu state={menu} onClose={closeMenu} />
      <Palette />
      <ExportDialog />
      <HistoryPanel />
      <ComparePicker />
      <CompareView />
    </div>
  )
}

// Keep the closing panel around only for its exit transition. The canvas
// and keyboard immediately behave as if it were gone.
function Sidebar({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) setMounted(true)
    else {
      const timer = setTimeout(() => setMounted(false), 220)
      return () => clearTimeout(timer)
    }
  }, [open])
  if (!open && !mounted) return null
  return <div className="sidebar-layer" inert={!open}>{children}</div>
}

function SaveStatus() {
  const tr = useT()
  const s = useDoc((x) => x.saveState)
  const err = useDoc((x) => x.saveError)
  const text = s === 'error' ? tr('Not saved — retrying', '未保存，正在重试')
    : s === 'saved' ? tr('Saved', '已保存')
    : s === 'saving' || s === 'dirty' ? tr('Saving…', '保存中…') : ''
  return (
    <span className={`save-status ${s === 'error' ? 'text-danger' : 'text-muted'}`} role="status" title={err || text}>
      {text && (s === 'error' ? <CloudOff size={14} /> : s === 'saved' ? <Check size={14} /> : <Loader2 size={14} className="animate-spin" />)}
      <span>{text}</span>
    </span>
  )
}

function TopBar() {
  const tr = useT()
  const hint = useShortcutHint()
  const doc = useDoc((s) => s.doc)!
  const outlineOpen = useUi((s) => s.outlineOpen)
  const mode = useUi((s) => s.themeMode)
  const inspectorOpen = useUi((s) => s.inspectorOpen)
  const searching = useUi((s) => s.searchOpen)
  const canUndo = useDoc((s) => s.past.length > 0)
  const canRedo = useDoc((s) => s.future.length > 0)
  const [title, setTitle] = useState(plainTitle(doc))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setTitle(plainTitle(doc))
  }, [doc, focused])
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  const appearance = tr(mode, { light: '浅色', dark: '深色', system: '跟随系统' }[mode])
  const actions = [
    { name: tr('Undo', '撤销'), key: hint('undo'), Icon: Undo2, disabled: !canUndo, run: undo },
    { name: tr('Redo', '重做'), key: hint('redo'), Icon: Redo2, disabled: !canRedo, run: redo },
    { name: tr('Command palette', '命令面板'), key: hint('palette'), Icon: Command, run: () => ui.setPalette(true) },
    { name: tr('Theme: ', '主题：') + appearance, Icon: ThemeIcon, run: cycleTheme },
    { name: tr('Settings', '设置'), key: modKey + ' ,', Icon: Settings2, run: () => ui.setSettings(true, 'general') },
  ]
  const tools = actions.map(({ name, key, Icon, disabled, run }) => (
    <button key={name} className="btn icon" aria-label={name} title={key ? name + ' (' + key + ')' : name} disabled={disabled} onClick={run}><Icon size={16} /></button>
  ))
  const more = useDropdown()

  return (
    <header data-tauri-drag-region className={`drag-region editor-header ${isMac && isTauri ? 'mac-inset' : ''}`}>
      <button className="btn icon no-drag" aria-label={tr('All maps', '全部导图')} title={tr('All maps', '全部导图')} onClick={() => void goHome()}><ArrowLeft size={17} /></button>
      <button className={`btn icon no-drag ${outlineOpen ? 'on' : ''}`} aria-label={tr('Toggle outline', '切换大纲')} aria-pressed={outlineOpen}
        title={tr('Outline', '大纲') + ' (' + hint('outline') + ')'} onClick={ui.toggleOutline}><PanelLeft size={17} /></button>
      <span className="tool-divider" />
      <input
        className="map-title no-drag"
        aria-label={tr('Map title', '导图标题')}
        value={title}
        title={title}
        dir="auto"
        spellCheck={false}
        onFocus={() => setFocused(true)}
        onChange={(e) => { setTitle(e.target.value); commit((d) => T.setText(d, d.root, e.target.value), { coalesce: 'title' }) }}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => { if (!e.nativeEvent.isComposing && (e.key === 'Enter' || e.key === 'Escape')) e.currentTarget.blur() }}
      />
      <div className="editor-status no-drag"><SaveStatus /><StatusSlot /></div>
      <div className="grow self-stretch" data-tauri-drag-region />
      <div className="no-drag flex items-center gap-0.5">
        <div className="hidden items-center gap-0.5 sm:flex">{tools.slice(0, 2)}<span className="tool-divider" /></div>
        <LayoutMenu />
        <TagFilter />
        <button className={`btn icon ${searching ? 'on' : ''}`} aria-label={tr('Find', '查找')} aria-pressed={searching}
          title={tr('Find', '查找') + ' (' + hint('search') + ')'} onClick={() => { if (searching) clearSearch(); ui.setSearch(!searching) }}><Search size={16} /></button>
        <div className="hidden items-center gap-0.5 sm:flex">{tools.slice(2)}</div>
        <div ref={more.ref} className="relative sm:hidden">
          <button className="btn icon" aria-expanded={more.open} aria-label={tr('More actions', '更多操作')} onClick={() => more.setOpen(!more.open)}><Ellipsis size={17} /></button>
          {more.open && <div className="glass rise absolute right-0 top-10 w-48 rounded-xl bg-solid p-1.5">
            {actions.map(({ name, Icon, disabled, run }) => (
              <button key={name} className="btn w-full justify-start" disabled={disabled} onClick={() => { more.setOpen(false); run() }}><Icon size={15} />{name}</button>
            ))}
          </div>}
        </div>
        <button className="btn export-tool" aria-label={tr('Export', '导出')} title={tr('Export', '导出') + ' (' + hint('export') + ')'} onClick={() => ui.setExport(true)}><Download size={15} /><span className="hidden lg:inline">{tr('Export', '导出')}</span></button>
        <span className="tool-divider" />
        <button className={`btn icon ${inspectorOpen ? 'on' : ''}`} aria-label={tr('Toggle side panel', '切换属性面板')} aria-pressed={inspectorOpen}
          title={tr('Side panel', '属性面板') + ' (' + hint('inspector') + ')'} onClick={ui.toggleInspector}><PanelRight size={17} /></button>
      </div>
    </header>
  )
}

function useDropdown() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  return { open, setOpen, ref }
}

function LayoutMenu() {
  const tr = useT()
  const layout = useDoc((s) => s.doc!.layout)
  const { open, setOpen, ref } = useDropdown()
  return (
    <div ref={ref} className="relative">
      <button className={`btn layout-tool ${open ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={tr('Layout', '布局')}>
        <ListTree size={16} />
        <span className="hidden lg:inline">{LAYOUTS.find((l) => l.id === layout)?.name.replace(/ ?[(（].*/, '')}</span>
        <ChevronDown size={13} className="hidden text-muted lg:inline" />
      </button>
      {open && (
        <div role="menu" className="glass rise absolute right-0 top-10 w-52 rounded-xl p-1.5" style={{ background: 'var(--panel-solid)' }}>
          {LAYOUTS.map((l) => (
            <button key={l.id} role="menuitemradio" aria-checked={layout === l.id} className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-hover"
              onClick={() => { setOpen(false); setLayout(l.id) }}>
              {l.name}
              {layout === l.id && <Check size={14} className="text-accent" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Dock({ compact }: { compact: boolean }) {
  const tr = useT()
  const hint = useShortcutHint()
  const k = useView((s) => s.k)
  const tool = useUi((s) => s.canvasTool)
  const spacing = compact ? 'gap-0 p-1 [&>span]:mx-0.5 [&_.btn]:w-[30px] [&_.btn]:min-w-[30px] [&_.btn]:px-0' : 'gap-0.5 p-1.5'
  const toolButton = 'btn icon aria-pressed:bg-indigo-100 aria-pressed:text-indigo-900 dark:aria-pressed:bg-indigo-400/25 dark:aria-pressed:text-indigo-200'
  return (
    <div data-compact={compact} className={`editor-floating editor-dock glass absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center overflow-x-auto rounded-2xl ${spacing}`}>
      <button className="btn" aria-label={tr('Child', '子节点')} onClick={() => addChild()} title={tr('Add child', '添加子节点') + ' (' + hint('child') + ')'}><CornerDownRight size={16} /> <span className="hidden sm:inline">{tr('Child', '子节点')}</span></button>
      <button className="btn" aria-label={tr('Sibling', '同级节点')} onClick={() => addSibling()} title={tr('Add sibling', '添加同级节点') + ' (' + hint('sibling') + ')'}><Plus size={16} /> <span className="hidden sm:inline">{tr('Sibling', '同级节点')}</span></button>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <button className="btn icon" aria-label={tr('Zoom out', '缩小')} title={tr('Zoom out', '缩小') + ' (' + hint('zout') + ')'} onClick={() => zoomBy(0.8)}><Minus size={16} /></button>
      <button className="btn tabular-nums" style={{ minWidth: compact ? 44 : 54 }} title={tr('Actual size', '实际大小') + ' (' + hint('zoom100') + ')'} onClick={resetZoom}>{Math.round(k * 100)}%</button>
      <button className="btn icon" aria-label={tr('Zoom in', '放大')} title={tr('Zoom in', '放大') + ' (' + hint('zin') + ')'} onClick={() => zoomBy(1.25)}><Plus size={16} /></button>
      <button className="btn icon" aria-label={tr('Fit to screen', '适应屏幕')} title={tr('Fit to screen', '适应屏幕') + ' (' + hint('fit') + ')'} onClick={() => fitCurrent()}><Maximize size={16} /></button>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <div role="group" aria-label={tr('Canvas tools', '画布工具')} className="flex shrink-0 items-center gap-0.5">
        <button className={toolButton} aria-label={tr('Hand tool', '抓手工具')} aria-pressed={tool === 'pan'}
          title={tr('Hand · Drag to pan the map', '抓手 · 拖动平移画布')} onClick={() => ui.setCanvasTool('pan')}>
          <Hand size={16} />
        </button>
        <button className={toolButton} aria-label={tr('Selection tool', '选择工具')} aria-pressed={tool === 'select'}
          title={tr('Select · Drag to select nodes', '选择 · 拖动框选节点')} onClick={() => ui.setCanvasTool('select')}>
          <MousePointer2 size={16} fill={tool === 'select' ? 'currentColor' : 'none'} />
        </button>
      </div>
    </div>
  )
}
