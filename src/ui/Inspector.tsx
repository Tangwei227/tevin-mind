import { Fragment, useState, type ReactNode } from 'react'
import { ExternalLink, ImagePlus, Link2, Plus, Trash2, X, Check, Smile } from 'lucide-react'
import { THEMES, resolveTheme } from '../core/themes'
import * as T from '../core/tree'
import { normalizeTag, setNodeTags } from '../core/tags'
import type { MindNode, Relation, ShapeKind } from '../core/types'
import { openExternal, pickFile, readImage } from '../io/files'
import { commit, floatSelection, groupSelection, primary, setConnectFrom, summarizeSelection, useDoc } from '../state/doc'
import { toast, useUi } from '../state/ui'
import { BGS, EDGES, LAYOUTS, setBg, setDirection, setEdge, setFont, setLayout, setMapTheme } from './commands'
import { FONT_CHOICES } from '../core/measure'
import type { FontId } from '../core/types'
import { AttachmentList } from './AttachmentList'
import { Backlinks, MapLinkFields, TaskFields } from './LinkPanels'
import { EMOJIS, NodeIcon, lucideIcons } from './icons'
import { NotesView } from './NotesView'
import { useT } from '../i18n'
import { mapLabel } from './mapLabels'

const Section = ({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) => (
  <section className="border-b border-line px-4 py-3.5">
    <div className="mb-2.5 flex items-center justify-between">
      <div className="label">{title}</div>
      {right}
    </div>
    {children}
  </section>
)

export function Inspector({ onClose }: { onClose: () => void }) {
  const tr = useT()
  const doc = useDoc((s) => s.doc)
  const selection = useDoc((s) => s.selection)
  const [tab, setTab] = useState<'node' | 'map'>('node')
  if (!doc) return null
  const id = primary()
  const node = id ? doc.nodes[id] : null
  const active = tab === 'node' && node ? 'node' : 'map'

  return (
    <aside className="glass editor-sidebar inspector-panel" aria-label={tr('Inspector', '属性面板')}>
      <div className="flex items-center gap-2 border-b border-line p-2">
        <div className="seg flex-1">
          <button className={active === 'node' ? 'on' : ''} style={{ flex: 1 }} disabled={!node} onClick={() => setTab('node')}>
            {selection.length > 1 ? tr(`${selection.length} nodes`, `${selection.length} 个节点`) : tr('Node', '节点')}
          </button>
          <button className={active === 'map' ? 'on' : ''} style={{ flex: 1 }} onClick={() => setTab('map')}>{tr('Map', '导图')}</button>
        </div>
        <button className="btn icon" aria-label={tr('Close panel', '关闭面板')} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{active === 'node' && node ? <NodePanel node={node} /> : <MapPanel />}</div>
    </aside>
  )
}

// ---------------- groups and brackets of the selected node ----------------

function ArrangeLists({ nodeId }: { nodeId: string }) {
  const tr = useT()
  const doc = useDoc((s) => s.doc)!
  const groups = (doc.groups ?? []).filter((g) => g.ids.includes(nodeId))
  const sums = (doc.summaries ?? []).filter((s) => {
    const kids = doc.nodes[s.parentId]?.children ?? []
    const i = kids.indexOf(nodeId)
    return i >= kids.indexOf(s.from) && i <= kids.indexOf(s.to) && i >= 0
  })
  if (!groups.length && !sums.length) return null
  return (
    <ul className="mt-3 space-y-1.5">
      {groups.map((g) => (
        <li key={g.id} className="flex items-center gap-1.5">
          <span className="text-[12px] text-muted">{tr('Group', '分组')}</span>
          <input className="field" style={{ height: 28, flex: 1, minWidth: 0 }} dir="auto" placeholder={tr('Label', '标签')} aria-label={tr('Group label', '分组标签')} value={g.label ?? ''}
            onChange={(e) => commit((d) => T.setGroupLabel(d, g.id, e.target.value), { coalesce: `grp:${g.id}` })} />
          <button className="btn icon" style={{ width: 24, height: 24 }} aria-label={tr('Remove group', '取消分组')} onClick={() => commit((d) => T.ungroup(d, g.id))}><X size={13} /></button>
        </li>
      ))}
      {sums.map((s) => (
        <li key={s.id} className="flex items-center gap-1.5">
          <span className="text-[12px] text-muted">{tr('Bracket', '概要')}</span>
          <input className="field" style={{ height: 28, flex: 1, minWidth: 0 }} dir="auto" placeholder={tr('Label', '标签')} aria-label={tr('Bracket label', '概要标签')} value={s.label}
            onChange={(e) => commit((d) => T.setSummaryLabel(d, s.id, e.target.value), { coalesce: `sum:${s.id}` })} />
          <button className="btn icon" style={{ width: 24, height: 24 }} aria-label={tr('Remove bracket', '移除概要')} onClick={() => commit((d) => T.removeSummary(d, s.id))}><X size={13} /></button>
        </li>
      ))}
    </ul>
  )
}

// ---------------- tags ----------------

/** Chips plus an input. Enter or comma adds; Backspace on an empty input removes the last tag. */
function TagEditor({ ids, tags }: { ids: string[]; tags: string[] }) {
  const tr = useT()
  const [v, setV] = useState('')
  const add = (raw: string) => {
    const parts = raw.split(/[,،]/).map(normalizeTag).filter(Boolean)
    if (!parts.length) return
    commit((d) => setNodeTags(d, ids, [...new Set([...tags, ...parts])]))
    setV('')
  }
  return (
    <div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr('Tags', '标签')}>
        {tags.map((t) => (
          <span key={t} data-tag={t} className="inline-flex items-center gap-1 rounded-full bg-hover px-2 py-0.5 text-[12px]" dir="auto">
            #{t}
            <button className="grid h-4 w-4 place-items-center rounded-full hover:bg-line" aria-label={tr(`Remove tag ${t}`, `移除标签 ${t}`)} onClick={() => commit((d) => setNodeTags(d, ids, tags.filter((x) => x !== t)))}>
              <X size={11} />
            </button>
          </span>
        ))}
      </div>
      <input
        className="field mt-2"
        dir="auto"
        placeholder={tr('Add a tag, press Enter', '输入标签，按 Enter 添加')}
        aria-label={tr('Add tag', '添加标签')}
        value={v}
        spellCheck={false}
        onChange={(e) => (/[,،]$/.test(e.target.value) ? add(e.target.value) : setV(e.target.value))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') { e.preventDefault(); add(v) }
          else if (e.key === 'Backspace' && !v && tags.length) commit((d) => setNodeTags(d, ids, tags.slice(0, -1)))
        }}
        onBlur={() => add(v)}
      />
    </div>
  )
}

// ---------------- node ----------------

const iconNames: Record<string, string> = {
  star: '星星', heart: '爱心', flag: '旗帜', bookmark: '书签', lightbulb: '灯泡', check: '对勾',
  warning: '警告', question: '疑问', target: '目标', rocket: '火箭', calendar: '日历', clock: '时钟',
  user: '用户', users: '团队', mail: '邮件', phone: '电话', globe: '地球', link: '链接', file: '文件', folder: '文件夹',
  image: '图片', music: '音乐', camera: '相机', code: '代码', database: '数据库', settings: '设置', shield: '盾牌',
  lock: '锁', key: '钥匙', tag: '标签', trophy: '奖杯', zap: '闪电', flame: '火焰', leaf: '叶子', sun: '太阳', moon: '月亮', cloud: '云',
  money: '金钱', cart: '购物车', book: '书本', learn: '学习', work: '工作', home: '家',
  pin: '位置', up: '赞', down: '踩', bell: '铃铛', gift: '礼物', edit: '编辑', search: '搜索', chart: '图表',
}

function NodePanel({ node }: { node: MindNode }) {
  const tr = useT()
  const doc = useDoc((s) => s.doc)!
  const selection = useDoc((s) => s.selection)
  const dark = useUi((s) => s.dark)
  const theme = resolveTheme(doc)
  const palette = theme.id === 'minimal' ? [] : dark ? theme.dark : theme.light
  const depth = T.depthOf(doc, node.id)
  const SHAPES: { id: ShapeKind | undefined; label: string }[] = [
    { id: undefined, label: tr('Auto', '自动') }, { id: 'pill', label: tr('Pill', '胶囊') }, { id: 'rounded', label: tr('Round', '圆角') }, { id: 'rect', label: tr('Box', '矩形') }, { id: 'plain', label: tr('Text', '文本') },
  ]
  const [iconOpen, setIconOpen] = useState(false)
  const [preview, setPreview] = useState(false)
  const [newItem, setNewItem] = useState('')

  const attachImage = async (file?: File) => {
    if (!file) return
    try {
      const img = await readImage(file)
      commit((d) => T.setNodeImage(d, node.id, img))
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('Could not add the image', '无法添加图片'), 'error')
    }
  }
  const done = node.checklist?.filter((c) => c.done).length ?? 0
  const total = node.checklist?.length ?? 0
  const related = doc.relations.filter((r) => r.from === node.id || r.to === node.id)

  return (
    <>
      <Section title={tr('Colour', '颜色')}>
        <div className="flex flex-wrap items-center gap-2">
          <button
            title={tr('Automatic', '自动')}
            aria-label={tr('Automatic colour', '自动配色')}
            onClick={() => commit((d) => T.setNodeColor(d, selection, undefined))}
            className="grid h-6 w-6 place-items-center rounded-full border border-dashed border-[var(--line-strong)] text-muted"
            style={{ outline: !node.color ? '2px solid var(--accent)' : undefined, outlineOffset: 2 }}
          >
            {!node.color && <Check size={12} />}
          </button>
          {palette.map((c, i) => (
            <button
              key={i}
              aria-label={tr(`Colour ${i + 1}`, `颜色 ${i + 1}`)}
              onClick={() => commit((d) => T.setNodeColor(d, selection, String(i)))}
              className="h-6 w-6 rounded-full"
              style={{ background: c, outline: node.color === String(i) ? `2px solid ${c}` : undefined, outlineOffset: 2, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.12)' }}
            />
          ))}
          <label className="relative grid h-6 w-6 cursor-pointer place-items-center overflow-hidden rounded-full" title={tr('Custom colour', '自定义颜色')}
            style={{ background: 'conic-gradient(#f43f5e,#f59e0b,#22c55e,#06b6d4,#6366f1,#d946ef,#f43f5e)', outline: node.color?.startsWith('#') ? '2px solid var(--ink)' : undefined, outlineOffset: 2 }}>
            <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={node.color?.startsWith('#') ? node.color : '#0d9488'}
              onChange={(e) => commit((d) => T.setNodeColor(d, selection, e.target.value), { coalesce: 'color' })} />
          </label>
        </div>
        {depth > 0 && <p className="mt-2 text-[11.5px] text-muted">{tr('Applies to this branch. Children inherit it unless they set their own.', '应用到当前分支。未单独设置颜色的子节点会沿用此颜色。')}</p>}
      </Section>

      <Section title={tr('Shape', '形状')}>
        <div className="seg w-full">
          {SHAPES.map((s) => (
            <button key={s.label} style={{ flex: 1, padding: 0 }} className={node.shape === s.id ? 'on' : ''} onClick={() => commit((d) => T.setNodeShape(d, selection, s.id))}>
              {s.label}
            </button>
          ))}
        </div>
      </Section>

      <Section
        title={tr('Icon', '图标')}
        right={node.icon ? <button className="text-[12px] text-muted hover:text-ink" onClick={() => commit((d) => T.setNodeIcon(d, selection, undefined))}>{tr('Remove', '移除')}</button> : null}
      >
        <button className="btn bordered w-full justify-between" onClick={() => setIconOpen((v) => !v)} aria-expanded={iconOpen}>
          <span className="flex items-center gap-2">
            {node.icon ? <NodeIcon icon={node.icon} size={16} /> : <Smile size={16} className="text-muted" />}
            {node.icon ? tr('Change icon', '更换图标') : tr('Add an icon', '添加图标')}
          </span>
        </button>
        {iconOpen && (
          <div className="rise mt-2 rounded-xl border border-line bg-solid p-2">
            <div className="grid grid-cols-8 gap-1">
              {Object.keys(lucideIcons).map((k) => (
                <button key={k} title={tr(k, iconNames[k] ?? k)} className={`btn icon ${node.icon === `lucide:${k}` ? 'on' : ''}`} style={{ width: '100%' }}
                  onClick={() => commit((d) => T.setNodeIcon(d, selection, `lucide:${k}`))}>
                  <NodeIcon icon={`lucide:${k}`} size={16} />
                </button>
              ))}
            </div>
            <div className="my-2 h-px bg-line" />
            <div className="grid grid-cols-8 gap-1">
              {EMOJIS.map((em) => (
                <button key={em} className={`btn icon ${node.icon === `emoji:${em}` ? 'on' : ''}`} style={{ width: '100%', fontSize: 16 }}
                  onClick={() => commit((d) => T.setNodeIcon(d, selection, `emoji:${em}`))}>
                  {em}
                </button>
              ))}
            </div>
          </div>
        )}
      </Section>

      <Section title={tr('Arrange', '排列')}>
        <div className="flex flex-wrap gap-1.5">
          <button className="btn bordered" onClick={() => groupSelection() || toast(tr('Select nodes that share the same parent to group them', '请选择同一父节点下的节点进行分组'))}>{tr('Group', '分组')}</button>
          <button className="btn bordered" onClick={() => summarizeSelection() || toast(tr('Select two or more neighbouring siblings for a bracket', '请选择至少两个相邻的同级节点来创建概要'))}>{tr('Bracket', '概要')}</button>
          <button className="btn bordered" disabled={node.id === doc.root || !node.parentId} onClick={() => floatSelection()}>{tr('Float', '设为浮动主题')}</button>
        </div>
        <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[13px]">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={!!node.sticky}
            onChange={(e) => commit((d) => { for (const id of selection) { if (e.target.checked) d.nodes[id].sticky = true; else delete d.nodes[id].sticky } })} />
          {tr('Sticky note (no connector line)', '便签（隐藏连接线）')}
        </label>
        <ArrangeLists nodeId={node.id} />
      </Section>

      <Section title={tr('Task', '任务')}>
        <TaskFields node={node} ids={selection} />
      </Section>

      <Section title={tr('Tags', '标签')}>
        <TagEditor ids={selection} tags={node.tags ?? []} />
      </Section>

      <Section
        title={tr('Notes', '备注')}
        right={
          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-muted" title={tr('Headings, lists, **bold**, `code`, links and $math$', '支持标题、列表、**粗体**、`代码`、链接和 $公式$')}>
            <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={node.notesFmt === 'md'}
              onChange={(e) => { setPreview(false); commit((d) => { if (e.target.checked) d.nodes[node.id].notesFmt = 'md'; else delete d.nodes[node.id].notesFmt }) }} />
            Markdown
          </label>
        }
      >
        {node.notesFmt === 'md' && (
          <div className="seg mb-2">
            <button className={!preview ? 'on' : ''} style={{ flex: 1 }} onClick={() => setPreview(false)}>{tr('Write', '编辑')}</button>
            <button className={preview ? 'on' : ''} style={{ flex: 1 }} onClick={() => setPreview(true)}>{tr('Preview', '预览')}</button>
          </div>
        )}
        {node.notesFmt === 'md' && preview ? (
          <NotesView md={node.notes ?? ''} />
        ) : (
          <textarea
            className="field"
            data-prose
            rows={4}
            dir="auto"
            style={{ resize: 'vertical', minHeight: 84 }}
            placeholder={node.notesFmt === 'md' ? tr('## Heading, - list, `code`, $x^2$ …', '## 标题、- 列表、`代码`、$x^2$ …') : tr('Write details, context, links…', '填写详细信息、背景、链接…')}
            value={node.notes ?? ''}
            onChange={(e) => commit((d) => void (d.nodes[node.id].notes = e.target.value || undefined), { coalesce: `notes:${node.id}` })}
          />
        )}
      </Section>

      <Section title={tr('Files', '附件')} right={node.attachments?.length ? <span className="text-[12px] tabular-nums text-muted">{node.attachments.length}</span> : null}>
        <AttachmentList nodeId={node.id} items={node.attachments ?? []} />
      </Section>

      <Section title={tr('Map link', '关联导图')}>
        <MapLinkFields node={node} />
        <div className="label mb-1.5 mt-3.5">{tr('Linked from', '反向链接')}</div>
        <Backlinks nodeId={node.id} />
      </Section>

      <Section title={tr('Link', '链接')} right={node.link ? <button className="btn icon" style={{ width: 24, height: 24 }} aria-label={tr('Open link', '打开链接')} onClick={() => void openExternal(node.link!)}><ExternalLink size={14} /></button> : null}>
        <div className="relative">
          <Link2 size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input className="field" style={{ paddingLeft: 30 }} placeholder="https://…" value={node.link ?? ''} spellCheck={false}
            onChange={(e) => commit((d) => void (d.nodes[node.id].link = e.target.value.trim() || undefined), { coalesce: `link:${node.id}` })} />
        </div>
      </Section>

      <Section title={tr('Image', '图片')} right={node.image ? <button className="text-[12px] text-muted hover:text-ink" onClick={() => commit((d) => T.setNodeImage(d, node.id, undefined))}>{tr('Remove', '移除')}</button> : null}>
        {node.image ? (
          <img src={node.image.src} alt="" className="max-h-40 w-full rounded-lg border border-line object-contain" />
        ) : (
          <button className="btn bordered w-full"
            onClick={async () => attachImage((await pickFile('image/*'))[0])}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void attachImage(e.dataTransfer.files[0]) }}>
            <ImagePlus size={15} /> {tr('Add image', '添加图片')}
          </button>
        )}
        <p className="mt-1.5 text-[11.5px] text-muted">{tr('You can also paste an image or drop one onto the map.', '也可以直接粘贴图片，或将图片拖到导图上。')}</p>
      </Section>

      <Section title={tr('Checklist', '清单')} right={total ? <span className="text-[12px] tabular-nums text-muted">{done}/{total}</span> : null}>
        {total > 0 && (
          <div className="mb-2.5 h-1.5 overflow-hidden rounded-full bg-hover">
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(done / total) * 100}%` }} />
          </div>
        )}
        <ul className="space-y-1">
          {node.checklist?.map((c) => (
            <li key={c.id} className="group flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={c.done}
                onChange={() => commit((d) => { const it = d.nodes[node.id].checklist?.find((x) => x.id === c.id); if (it) it.done = !it.done })} />
              <input className="flex-1 bg-transparent py-1 text-[13px] outline-none" style={{ textDecoration: c.done ? 'line-through' : undefined, opacity: c.done ? 0.55 : 1 }}
                value={c.text}
                onChange={(e) => commit((d) => { const it = d.nodes[node.id].checklist?.find((x) => x.id === c.id); if (it) it.text = e.target.value }, { coalesce: `check:${c.id}` })} />
              <button className="btn icon opacity-0 group-hover:opacity-100 focus-visible:opacity-100" style={{ width: 24, height: 24 }} aria-label={tr('Remove item', '移除清单项')}
                onClick={() => commit((d) => { const n = d.nodes[node.id]; n.checklist = n.checklist?.filter((x) => x.id !== c.id); if (!n.checklist?.length) delete n.checklist })}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
        <form className="mt-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) { commit((d) => void T.addChecklistItem(d, node.id, newItem.trim())); setNewItem('') } }}>
          <input className="field" placeholder={tr('Add an item…', '添加清单项…')} value={newItem} onChange={(e) => setNewItem(e.target.value)} />
          <button className="btn icon bordered" type="submit" aria-label={tr('Add item', '添加清单项')} disabled={!newItem.trim()}><Plus size={15} /></button>
        </form>
      </Section>

      <Section title={tr('Links between nodes', '节点关联')} right={<button className="text-[12px] text-accent hover:underline" onClick={() => { setConnectFrom(node.id); toast(tr('Click the node to link to · Esc to cancel', '点击目标节点，按 Esc 取消')) }}>{tr('Link to…', '关联到…')}</button>}>
        {related.length === 0 ? (
          <p className="text-[12px] text-muted">{tr('Draw a dashed line between ideas that are related but not parent and child.', '用虚线连接有关联但没有父子关系的节点。')}</p>
        ) : (
          <ul className="space-y-1">
            {related.map((r) => {
              const other = doc.nodes[r.from === node.id ? r.to : r.from]
              return (
                <Fragment key={r.id}>
                <li className="flex items-center gap-2 text-[13px]">
                  <span className="flex-1 truncate">{r.from === node.id ? '→' : '←'} {other?.text || tr('New idea', '新想法')}</span>
                  <button className="btn icon" style={{ width: 24, height: 24 }} aria-label={tr('Remove link', '移除关联')} onClick={() => commit((d) => T.removeRelation(d, r.id))}><X size={13} /></button>
                </li>
                <li className="-mt-0.5 mb-2 flex items-center gap-1.5 pl-5">
                  <input className="field" style={{ height: 28, flex: 1, minWidth: 0 }} dir="auto" placeholder={tr('Label', '标签')} aria-label={tr('Link label', '关联标签')} value={r.label ?? ''}
                    onChange={(e) => commit((d) => T.updateRelation(d, r.id, { label: e.target.value }), { coalesce: `rel:${r.id}` })} />
                  <select className="field" style={{ height: 28, width: 62, padding: '0 4px' }} aria-label={tr('Arrow', '箭头')} value={r.arrow ?? 'end'}
                    onChange={(e) => commit((d) => T.updateRelation(d, r.id, { arrow: e.target.value as Relation['arrow'] }))}>
                    <option value="end">→</option><option value="both">↔</option><option value="none">—</option>
                  </select>
                  <select className="field" style={{ height: 28, width: 62, padding: '0 4px' }} aria-label={tr('Line style', '线型')} value={r.dash ?? 'dashed'}
                    onChange={(e) => commit((d) => T.updateRelation(d, r.id, { dash: e.target.value as Relation['dash'] }))}>
                    <option value="dashed">- -</option><option value="solid">——</option><option value="dotted">···</option>
                  </select>
                </li>
                </Fragment>
              )
            })}
          </ul>
        )}
      </Section>
    </>
  )
}

// ---------------- map ----------------

const layoutGlyph: Record<string, string> = {
  mindmap: 'M4 12h6m4 0h6M10 12c2 0 2-5 5-5M10 12c2 0 2 5 5 5M14 12c-2 0-2-5-5-5M14 12c-2 0-2 5-5 5',
  right: 'M5 12h4c3 0 3-6 6-6h4M9 12c3 0 3 6 6 6h4M9 12h10',
  left: 'M19 12h-4c-3 0-3-6-6-6H5M15 12c-3 0-3 6-6 6H5M15 12H5',
  down: 'M12 5v4c0 3-6 3-6 6v4M12 9c0 3 6 3 6 6v4M12 9v10',
  up: 'M12 19v-4c0-3-6-3-6-6V5M12 15c0-3 6-3 6-6V5M12 15V5',
  radial: 'M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 10V4M13.7 13l5 3M10.3 13l-5 3',
}

function MapPanel() {
  const tr = useT()
  const doc = useDoc((s) => s.doc)!
  const dark = useUi((s) => s.dark)
  const compactNames: Record<string, string> = {
    mindmap: tr('Mind map', '双侧展开'),
    up: tr('Org chart ↑', '向上展开'),
    down: tr('Org chart ↓', '向下展开'),
  }
  return (
    <>
      <Section title={tr('Layout', '布局')}>
        <div className="grid grid-cols-3 gap-1.5">
          {LAYOUTS.map((l) => (
            <button key={l.id} onClick={() => setLayout(l.id)} title={l.name} aria-label={l.name} aria-pressed={doc.layout === l.id}
              className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-[11px] transition-colors ${doc.layout === l.id ? 'border-accent bg-active text-accent' : 'border-line hover:bg-hover'}`}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={layoutGlyph[l.id]} /></svg>
              {compactNames[l.id] ?? l.name}
            </button>
          ))}
        </div>
      </Section>
      <Section title={tr('Lines', '连接线')}>
        <div className="seg w-full">
          {EDGES.map((e) => (
            <button key={e.id} style={{ flex: 1 }} className={doc.edge === e.id ? 'on' : ''} onClick={() => setEdge(e.id)}>{e.name}</button>
          ))}
        </div>
      </Section>
      <Section title={tr('Colour theme', '配色主题')}>
        <div className="grid grid-cols-2 gap-1.5">
          {THEMES.map((t) => (
            <button key={t.id} aria-pressed={!doc.customTheme && doc.themeId === t.id} onClick={() => setMapTheme(t.id)}
              className={`flex items-center gap-2 rounded-xl border p-2 text-left text-[12.5px] transition-colors ${!doc.customTheme && doc.themeId === t.id ? 'border-accent bg-active' : 'border-line hover:bg-hover'}`}>
              <span className="flex -space-x-1">
                {(dark ? t.dark : t.light).slice(0, 4).map((c, i) => (
                  <span key={i} className="h-4 w-4 rounded-full ring-2 ring-[var(--panel-solid)]" style={{ background: c }} />
                ))}
              </span>
              {mapLabel(t)}
            </button>
          ))}
        </div>
      </Section>
      <Section
        title={tr('Custom colours', '自定义配色')}
        right={doc.customTheme ? <button className="text-[12px] text-muted hover:text-ink" onClick={() => commit((d) => void delete d.customTheme)}>{tr('Reset', '重置')}</button> : null}
      >
        {doc.customTheme ? (
          <div className="grid grid-cols-8 gap-1.5" role="group" aria-label={tr('Custom palette', '自定义调色板')}>
            {doc.customTheme.map((c, i) => (
              <input key={i} type="color" aria-label={tr(`Colour ${i + 1}`, `颜色 ${i + 1}`)} value={c} className="h-7 w-full cursor-pointer rounded-md border border-line bg-transparent p-0"
                onChange={(e) => commit((d) => void (d.customTheme && (d.customTheme[i] = e.target.value)), { coalesce: `palette:${i}` })} />
            ))}
          </div>
        ) : (
          <button className="btn bordered w-full" onClick={() => commit((d) => void (d.customTheme = [...resolveTheme(d).light]))}>{tr('Edit the eight colours', '编辑 8 种颜色')}</button>
        )}
        <p className="mt-1.5 text-[11.5px] text-muted">{tr('The first two colours colour the central idea.', '前两种颜色用于中心主题。')}</p>
      </Section>
      <Section title={tr('Font', '字体')}>
        <select className="field" aria-label={tr('Map font', '导图字体')} value={doc.font ?? 'inter'} onChange={(e) => setFont(e.target.value as FontId)}>
          {FONT_CHOICES.map((f) => <option key={f.id} value={f.id}>{mapLabel(f)}</option>)}
        </select>
      </Section>
      <Section title={tr('Direction', '方向')}>
        <div className="seg w-full" role="group" aria-label={tr('Map direction', '导图方向')}>
          <button style={{ flex: 1 }} className={doc.dir !== 'rtl' ? 'on' : ''} onClick={() => setDirection('ltr')}>{tr('Left to right', '从左到右')}</button>
          <button style={{ flex: 1 }} className={doc.dir === 'rtl' ? 'on' : ''} onClick={() => setDirection('rtl')}>{tr('Right to left', '从右到左')}</button>
        </div>
        <p className="mt-1.5 text-[11.5px] text-muted">{tr('Right to left mirrors the whole map, for Persian, Arabic and Hebrew.', '从右到左会镜像整张导图，适用于波斯语、阿拉伯语和希伯来语。')}</p>
      </Section>
      <Section title={tr('Background', '背景')}>
        <div className="seg w-full">
          {BGS.map((b) => (
            <button key={b.id} style={{ flex: 1 }} className={doc.bg === b.id ? 'on' : ''} onClick={() => setBg(b.id)}>{b.name}</button>
          ))}
        </div>
      </Section>
      <Section title={tr('Linked from', '反向链接')}>
        <Backlinks />
      </Section>
      <Section title={tr('About this map', '导图信息')}>
        <dl className="grid grid-cols-2 gap-y-1 text-[12.5px]">
          <dt className="text-muted">{tr('Ideas', '节点')}</dt><dd className="text-right tabular-nums">{Object.keys(doc.nodes).length}</dd>
          <dt className="text-muted">{tr('Links', '关联')}</dt><dd className="text-right tabular-nums">{doc.relations.length}</dd>
          <dt className="text-muted">{tr('Created', '创建时间')}</dt><dd className="text-right">{new Date(doc.meta.createdAt).toLocaleDateString(tr('en', 'zh-CN'))}</dd>
          <dt className="text-muted">{tr('Edited', '修改时间')}</dt><dd className="text-right">{new Date(doc.meta.updatedAt).toLocaleString(tr('en', 'zh-CN'), { dateStyle: 'medium', timeStyle: 'short' })}</dd>
        </dl>
      </Section>
    </>
  )
}
