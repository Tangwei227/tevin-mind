import { editLink } from './editLink'
import { copyMapImage } from './copyMapImage'
import { THEMES } from '../core/themes'
import type { BgKind, EdgeKind, FontId, LayoutKind } from '../core/types'
import { t } from '../i18n'
import { focusNode } from '../state/search'
import { shortcutHint, type ShortcutId } from '../state/shortcuts'
import { mapLabel } from './mapLabels'
import { isTauri, modKey } from '../io/env'
import {
  addChild, addFloatAt, addSibling, commit, deleteSelection, duplicateSelection, expandToLevel, floatSelection, groupSelection, indent, outdent, redo, reorder, select,
  selectAll, setConnectFrom, toggleFocus, startEdit, summarizeSelection, toggleCollapse, undo, ungroupSelection, useDoc, primary,
} from '../state/doc'
import { flushSave } from '../state/persist'
import { startPresentation } from '../state/present'
import { createMap, refreshLibrary, useLibrary } from '../state/library'
import { saveAsTemplate } from '../state/templates'
import { useRegistry } from '../plugins/host'
import { startTour } from '../state/tour'
import { cycleTheme, goTo, toast, ui } from '../state/ui'
import { fitView, screenToWorld, setView, useView, visibleCenterX, zoomBy } from '../state/view'

export interface Command {
  id: string
  title: string
  group: string
  hint?: string
  /** More words that find this command in the palette. */
  keywords?: string
  run: () => void
}

export const LAYOUTS: { id: LayoutKind; name: string }[] = [
  { id: 'mindmap', get name() { return t('Mind map (both sides)', '思维导图（双侧）') } },
  { id: 'right', get name() { return t('Right tree', '向右展开') } },
  { id: 'left', get name() { return t('Left tree', '向左展开') } },
  { id: 'down', get name() { return t('Org chart (down)', '组织结构图（向下）') } },
  { id: 'up', get name() { return t('Org chart (up)', '组织结构图（向上）') } },
  { id: 'radial', get name() { return t('Radial', '放射状') } },
]
export const EDGES: { id: EdgeKind; name: string }[] = [
  { id: 'curve', get name() { return t('Curved', '曲线') } },
  { id: 'elbow', get name() { return t('Elbow', '折线') } },
  { id: 'straight', get name() { return t('Straight', '直线') } },
]
export const BGS: { id: BgKind; name: string }[] = [
  { id: 'dots', get name() { return t('Dots', '点阵') } },
  { id: 'grid', get name() { return t('Grid', '网格') } },
  { id: 'none', get name() { return t('Plain', '纯色') } },
]

export const setLayout = (layout: LayoutKind) => {
  commit((d) => void (d.layout = layout))
  setTimeout(fitCurrent, 30)
}
export const setEdge = (edge: EdgeKind) => commit((d) => void (d.edge = edge))
export const setMapTheme = (id: string) => commit((d) => { d.themeId = id; delete d.customTheme })
export const setFont = (font: FontId | undefined) => commit((d) => { if (font && font !== 'inter') d.font = font; else delete d.font })
export const setDirection = (dir: 'ltr' | 'rtl') => {
  commit((d) => { if (dir === 'rtl') d.dir = 'rtl'; else delete d.dir })
  setTimeout(fitCurrent, 30)
}
export const setBg = (bg: BgKind) => commit((d) => void (d.bg = bg))

export function fitCurrent(animate = true) {
  const l = useDoc.getState().layout
  if (l) fitView(l.bounds, animate)
}

export function fitSelection() {
  const { layout, selection } = useDoc.getState()
  if (!layout) return
  const boxes = selection.map((id) => layout.boxes[id]).filter(Boolean)
  if (!boxes.length) return fitCurrent()
  const x0 = Math.min(...boxes.map((b) => b.x))
  const y0 = Math.min(...boxes.map((b) => b.y))
  const x1 = Math.max(...boxes.map((b) => b.x + b.w))
  const y1 = Math.max(...boxes.map((b) => b.y + b.h))
  fitView({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

export function resetZoom() {
  const { h, k, x, y } = useView.getState()
  const center = visibleCenterX()
  const cx = (center - x) / k
  const cy = (h / 2 - y) / k
  setView({ k: 1, x: center - cx, y: h / 2 - cy })
}

export async function goHome() {
  await flushSave()
  goTo({ name: 'dashboard' })
}

export async function newMapAndOpen() {
  await flushSave()
  const id = await createMap('blank')
  goTo({ name: 'editor', id })
}

/** World position of the middle of the visible canvas. */
function centre(): [number, number] {
  const p = screenToWorld(visibleCenterX(), useView.getState().h / 2)
  return [p.x, p.y]
}

const groups = {
  Edit: '编辑', Arrange: '排列', View: '视图', Map: '导图', Help: '帮助',
  Layout: '布局', Lines: '连线', Theme: '主题',
}
type Group = keyof typeof groups

function command(group: Group, id: string, en: string, zh: string, run: () => void, hint?: string): Command {
  return { group: t(group, groups[group]), id, title: t(en, zh), keywords: en, run, hint }
}

// The keyboard, shortcut editor and command palette share these actions.
export function shortcutCommands() {
  const c = (group: Group, id: ShortcutId, en: string, zh: string, run: () => void) =>
    ({ ...command(group, id, en, zh, run, shortcutHint(id)), id })
  const present = (mode: 'node' | 'branch') => {
    if (!startPresentation(mode)) toast(t('Add some ideas to present first', '请先添加节点再开始演示'))
  }
  return [
    c('Edit', 'child', 'Add child', '添加子节点', () => addChild()),
    c('Edit', 'sibling', 'Add sibling', '添加同级节点', () => addSibling()),
    c('Edit', 'sibling-before', 'Add sibling above', '在上方添加同级节点', () => addSibling(true)),
    c('Edit', 'edit', 'Edit text', '编辑文本', () => startEdit(undefined, false, 'end')),
    c('Edit', 'link', 'Add or edit link', '添加或编辑链接', () => void editLink()),
    c('Edit', 'dup', 'Duplicate', '创建副本', duplicateSelection),
    c('Edit', 'del', 'Delete', '删除', deleteSelection),
    c('Edit', 'undo', 'Undo', '撤销', undo),
    c('Edit', 'redo', 'Redo', '重做', redo),
    c('Edit', 'selall', 'Select all', '全选', selectAll),
    c('Edit', 'indent', 'Indent (make child of previous)', '缩进为上一节点的子节点', indent),
    c('Edit', 'outdent', 'Outdent (move up a level)', '减少缩进，提升一级', outdent),
    c('Edit', 'up', 'Move up among siblings', '在同级节点中上移', () => reorder(-1)),
    c('Edit', 'down', 'Move down among siblings', '在同级节点中下移', () => reorder(1)),
    c('View', 'root', 'Go to central idea', '定位到中心节点', () => {
      const root = useDoc.getState().doc?.root
      if (root) focusNode(root)
    }),
    c('View', 'present', 'Present: one idea at a time', '逐个节点演示', () => present('node')),
    c('View', 'present-branch', 'Present: one branch at a time', '逐个分支演示', () => present('branch')),
    c('View', 'focus', 'Focus on selected branch / leave focus', '聚焦所选分支或退出聚焦', () => { toggleFocus(); setTimeout(fitCurrent, 30) }),
    c('View', 'collapse', 'Collapse / expand', '折叠或展开', () => toggleCollapse()),
    c('View', 'fit', 'Fit map to screen', '适应屏幕', () => fitCurrent()),
    c('View', 'zoom100', 'Actual size', '实际大小', resetZoom),
    c('View', 'zin', 'Zoom in', '放大', () => zoomBy(1.25)),
    c('View', 'zout', 'Zoom out', '缩小', () => zoomBy(0.8)),
    c('View', 'outline', 'Toggle outline panel', '显示或隐藏大纲', ui.toggleOutline),
    c('View', 'inspector', 'Toggle side panel', '显示或隐藏属性栏', ui.toggleInspector),
    c('Map', 'search', 'Find in map', '在导图中查找', () => ui.setSearch(true)),
    c('Map', 'export', 'Export…', '导出…', () => ui.setExport(true)),
    c('Map', 'copy-image', 'Copy map as PNG', '复制导图为 PNG 图片', () => void copyMapImage()),
    c('Map', 'save', 'Save now', '立即保存', () => void flushSave().then(() => toast(t('Saved', '已保存'), 'success'))),
    c('Map', 'palette', 'Command palette', '命令面板', () => ui.setPalette(true)),
    { ...c('Help', 'help', 'Keyboard shortcuts', '键盘快捷键', () => ui.setHelp(true)), keywords: '? help shortcut keys hotkeys cheat sheet 快捷键' },
  ]
}

export function buildCommands(includePlugins = true): Command[] {
  const c = command
  const list: Command[] = [
    ...shortcutCommands().filter(({ id }) => id !== 'palette'),
    c('Edit', 'connect', 'Link to another node…', '连接到其他节点…', () => {
      const p = primary()
      if (p) {
        setConnectFrom(p)
        toast(t('Click the node to link to · Esc to cancel', '点击要连接的节点，按 Esc 取消'))
      }
    }),
    c('Arrange', 'group', 'Group selected siblings (boundary)', '为所选同级节点添加外框', () => {
      if (!groupSelection()) toast(t('Select nodes that share the same parent to group them', '请选择同一父节点下的节点来分组'))
    }),
    c('Arrange', 'ungroup', 'Remove group around selection', '移除所选节点的外框', () => {
      if (!ungroupSelection()) toast(t('The selection is not in a group', '所选节点未分组'))
    }),
    c('Arrange', 'summary', 'Add summary bracket over selected siblings', '为所选同级节点添加概要', () => {
      if (!summarizeSelection()) toast(t('Select two or more neighbouring siblings for a bracket', '请至少选择两个相邻的同级节点来添加概要'))
    }),
    c('Arrange', 'float', 'Make selection a floating branch', '将所选节点转为浮动分支', () => {
      if (!floatSelection()) toast(t('Select a node that is not the central idea', '请选择中心节点以外的节点'))
    }),
    c('Arrange', 'new-float', 'Add floating node', '添加浮动节点', () => addFloatAt(...centre())),
    c('Arrange', 'new-sticky', 'Add sticky note', '添加便签', () => addFloatAt(...centre(), true)),
    c('View', 'expand-all', 'Expand all', '全部展开', () => expandToLevel(null)),
    c('View', 'collapse-1', 'Collapse to level 1', '折叠到第 1 级', () => expandToLevel(1)),
    c('View', 'collapse-2', 'Collapse to level 2', '折叠到第 2 级', () => expandToLevel(2)),
    c('View', 'fit-sel', 'Zoom to selection', '缩放至所选节点', fitSelection),
    c('View', 'theme-mode', 'Switch light / dark / system', '切换浅色、深色或跟随系统', cycleTheme),
    c('View', 'clear-tags', 'Clear tag filter', '清除标签筛选', () => ui.setTagFilter([])),
    c('Map', 'dir-rtl', 'Direction: right to left (mirror the map)', '从右向左排列（镜像导图）', () => setDirection('rtl')),
    c('Map', 'dir-ltr', 'Direction: left to right', '从左向右排列', () => setDirection('ltr')),
    c('Map', 'history', 'History of this map…', '查看导图历史…', () => ui.setHistory(true)),
    c('Map', 'compare', 'Compare with another map…', '与其他导图比较…', () => { if (!useLibrary.getState().loaded) void refreshLibrary(); ui.setComparePicker(true) }),
    c('Map', 'save-template', 'Save this map as a template', '将导图保存为模板', () => {
      void saveAsTemplate().then(() => toast(t('Saved as a template. Find it on the maps page.', '已存为模板，可在导图列表中找到。'), 'success')).catch((e) => toast(String(e instanceof Error ? e.message : e), 'error'))
    }),
    c('Map', 'new', 'New map', '新建导图', () => void newMapAndOpen()),
    c('Map', 'home', 'All maps', '全部导图', () => void goHome()),
    { ...c('Help', 'tour', 'Show the quick tour', '查看新手引导', () => startTour(true)), keywords: 'tour tutorial guide intro start' },
    c('Help', 'settings', 'Settings and plugins…', '设置与插件…', () => ui.setSettings(true, 'general'), `${modKey} ,`),
  ]
  if (!isTauri && import.meta.env.MODE !== 'pages') list.push({ ...c('Help', 'download', 'Download the desktop app', '下载桌面应用', () => ui.setDownload(true)), keywords: 'download install installer mac windows linux dmg exe app' })
  for (const l of LAYOUTS) list.push(c('Layout', `layout-${l.id}`, `Layout: ${l.name}`, `布局 · ${l.name}`, () => setLayout(l.id)))
  for (const e of EDGES) list.push(c('Lines', `edge-${e.id}`, `Lines: ${e.name}`, `连线 · ${e.name}`, () => setEdge(e.id)))
  for (const theme of THEMES) list.push(c('Theme', `theme-${theme.id}`, `Colour theme: ${theme.name}`, `配色 · ${mapLabel(theme)}`, () => setMapTheme(theme.id)))
  for (const b of BGS) list.push(c('Theme', `bg-${b.id}`, `Background: ${b.name}`, `背景 · ${b.name}`, () => setBg(b.id)))
  if (includePlugins) {
    for (const p of useRegistry.getState().commands) list.push({ id: p.id, title: p.title, group: p.group, hint: p.hint, run: p.run })
  }
  return list
}

export { select }
