import { useEffect, useState } from 'react'
import { Copy, FileCode2, FileImage, FileJson, FileText, FileType2, Globe, List, Loader2, Shapes, X } from 'lucide-react'
import { useRegistry } from '../plugins/host'
import { buildSvg, exportMap, type ExportFormat } from '../io/exporters'
import { copyMapImage } from './copyMapImage'
import { matchShortcut, useShortcutHint } from '../state/shortcuts'
import { useDoc } from '../state/doc'
import { toast, ui, useUi } from '../state/ui'
import { Modal } from './Overlays'
import { useT } from '../i18n'

function exportFormats(tr: ReturnType<typeof useT>): { id: ExportFormat; name: string; ext: string; blurb: string; icon: typeof FileImage; visual: boolean }[] {
  return [
    { id: 'png', name: tr('PNG image', 'PNG 图片'), ext: '.png', blurb: tr('Sharp raster image, great for slides and chat.', '清晰的位图，适合插入幻灯片或在聊天中分享。'), icon: FileImage, visual: true },
    { id: 'svg', name: tr('SVG vector', 'SVG 矢量图'), ext: '.svg', blurb: tr('Scales forever. Opens in Figma, Illustrator, browsers.', '可无损缩放，支持 Figma、Illustrator 和浏览器。'), icon: Shapes, visual: true },
    { id: 'pdf', name: tr('PDF (vector)', 'PDF（矢量）'), ext: '.pdf', blurb: tr('Sharp at any zoom, text can be selected and searched.', '缩放后依然清晰，文字可选中和搜索。'), icon: FileType2, visual: true },
    { id: 'pdfimage', name: tr('PDF (image)', 'PDF（图片）'), ext: '.pdf', blurb: tr('The map as one picture on a page. Works for every script.', '将导图以单张图片保存到一页中，支持各种文字。'), icon: FileType2, visual: true },
    { id: 'md', name: tr('Markdown outline', 'Markdown 大纲'), ext: '.md', blurb: tr('Nested list with notes and checklists.', '包含备注和清单的多级列表。'), icon: FileText, visual: false },
    { id: 'opml', name: tr('OPML outline', 'OPML 大纲'), ext: '.opml', blurb: tr('Nested outline for outliners and feed readers.', '适用于大纲编辑器和订阅阅读器的多级大纲。'), icon: List, visual: false },
    { id: 'html', name: tr('Web page', '网页'), ext: '.html', blurb: tr('One file you can open anywhere: pan, zoom, collapse, read notes.', '单个网页文件，可平移、缩放、折叠节点和阅读备注。'), icon: Globe, visual: false },
    { id: 'json', name: tr('Mindroot file', 'Mindroot 文件'), ext: '.json', blurb: tr('Full-fidelity backup you can re-import.', '完整备份，可重新导入。'), icon: FileJson, visual: false },
  ]
}

export function ExportDialog() {
  const open = useUi((s) => s.exportOpen)
  if (!open) return null
  return <Inner />
}

function Inner() {
  const tr = useT()
  const hint = useShortcutHint()
  const copyLabel = tr('Copy image to clipboard', '复制图片到剪贴板')
  const doc = useDoc((s) => s.doc)!
  const appDark = useUi((s) => s.dark)
  const [format, setFormat] = useState<ExportFormat>('png')
  const [dark, setDark] = useState(appDark)
  const [transparent, setTransparent] = useState(false)
  const [scale, setScale] = useState<1 | 2 | 3>(2)
  const [busy, setBusy] = useState<'file' | 'clipboard' | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const pluginFormats = useRegistry((s) => s.exporters)
  const formats = [
    ...exportFormats(tr),
    ...pluginFormats.map((p) => ({ id: `plugin:${p.id}` as ExportFormat, name: p.title, ext: p.extension, blurb: tr('Added by a plugin.', '由插件提供。'), icon: FileCode2, visual: false })),
  ]
  const f = formats.find((x) => x.id === format) ?? formats[0]

  useEffect(() => {
    if (!f.visual) return setPreview(null)
    let url: string | null = null
    let alive = true
    const t = setTimeout(async () => {
      try {
        const { svg } = await buildSvg(doc, { dark, transparent, scale })
        if (!alive) return
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
        setPreview(url)
      } catch {
        setPreview(null)
      }
    }, 60)
    return () => {
      alive = false
      clearTimeout(t)
      if (url) URL.revokeObjectURL(url)
    }
  }, [doc, dark, transparent, scale, f.visual])

  const run = async (target: 'file' | 'clipboard') => {
    setBusy(target)
    try {
      const options = { dark, transparent, scale }
      if (target === 'clipboard') {
        if (await copyMapImage(options)) ui.setExport(false)
        return
      }
      const ok = await exportMap(doc, format, options)
      if (ok) {
        toast(tr(`Exported ${f.name}`, `已导出 ${f.name}`), 'success')
        ui.setExport(false)
      }
    } catch (e) {
      toast(tr(`Export failed: ${e instanceof Error ? e.message : e}`, `导出失败：${e instanceof Error ? e.message : e}`), 'error')
    } finally {
      setBusy(null)
    }
  }

  // A modal owns keyboard focus, so the editor's global shortcuts are suspended here.
  useEffect(() => {
    if (format !== 'png') return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || matchShortcut(e) !== 'copy-image') return
      e.preventDefault()
      if (!busy && !e.repeat) void run('clipboard')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [format, busy, dark, transparent, scale])

  return (
    <Modal onClose={() => ui.setExport(false)} label={tr('Export', '导出')} width={780} top="8vh">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">{tr('Export “', '导出“')}{doc.meta.title}”</h2>
        <button className="btn icon" aria-label={tr('Close', '关闭')} onClick={() => ui.setExport(false)}><X size={16} /></button>
      </div>
      <div className="grid max-h-[calc(84vh-58px)] gap-0 overflow-y-auto sm:grid-cols-[250px_minmax(0,1fr)]">
        <div className="space-y-1 border-line p-3 sm:border-r">
          {formats.map((x) => (
            <button key={x.id} onClick={() => setFormat(x.id)} aria-pressed={format === x.id}
              className={`flex w-full items-start gap-3 rounded-xl border p-2.5 text-left transition-colors ${format === x.id ? 'border-accent bg-active' : 'border-transparent hover:bg-hover'}`}>
              <x.icon size={18} className={format === x.id ? 'text-accent' : 'text-muted'} />
              <span>
                <span className="block text-[13.5px] font-medium">{x.name} <span className="text-muted">{x.ext}</span></span>
                <span className="block text-[11.5px] leading-snug text-muted">{x.blurb}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="flex min-h-[340px] flex-col p-4">
          {f.visual ? (
            <>
              <div className="relative flex min-h-[220px] flex-1 items-center justify-center overflow-hidden rounded-xl border border-line"
                style={{ background: transparent ? 'repeating-conic-gradient(var(--hover) 0% 25%, transparent 0% 50%) 50% / 16px 16px' : undefined }}>
                {preview ? <img src={preview} alt={tr('Export preview', '导出预览')} className="max-h-[300px] max-w-full object-contain" /> : <Loader2 className="animate-spin text-muted" />}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
                <div role="group" aria-label={tr('Appearance', '外观')} className="flex items-center gap-2 text-[13px]">
                  <span className="text-muted">{tr('Appearance', '外观')}</span>
                  <span className="seg">
                    <button aria-pressed={!dark} className={!dark ? 'on' : ''} onClick={() => setDark(false)}>{tr('Light', '浅色')}</button>
                    <button aria-pressed={dark} className={dark ? 'on' : ''} onClick={() => setDark(true)}>{tr('Dark', '深色')}</button>
                  </span>
                </div>
                {(format === 'png' || format === 'svg') && (
                  <label className="flex cursor-pointer items-center gap-2 text-[13px]">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} />
                    {tr('Transparent background', '透明背景')}
                  </label>
                )}
                {format !== 'svg' && (
                  <div role="group" aria-label={tr('Quality', '质量')} className="flex items-center gap-2 text-[13px]">
                    <span className="text-muted">{tr('Quality', '质量')}</span>
                    <span className="seg">
                      {([1, 2, 3] as const).map((s) => (
                        <button key={s} aria-pressed={scale === s} className={scale === s ? 'on' : ''} onClick={() => setScale(s)}>{s}×</button>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--line-strong)] p-6 text-center">
              <f.icon size={32} className="text-muted" />
              <p className="max-w-xs text-[13px] text-muted">{f.blurb}</p>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-[12px] text-muted">{Object.keys(doc.nodes).length} {tr('ideas', '个节点')}</span>
            {format === 'png' && (
              <button className="btn bordered h-9" disabled={!!busy} onClick={() => void run('clipboard')}
                aria-label={copyLabel} title={copyLabel + ' (' + hint('copy-image') + ')'}>
                {busy === 'clipboard' ? <Loader2 size={15} className="animate-spin" /> : <Copy size={15} />}
                {tr('Copy image', '复制图片')} <kbd className="hidden md:inline">{hint('copy-image')}</kbd>
              </button>
            )}
            <button className="btn primary" style={{ height: 36, paddingInline: 18 }} onClick={() => void run('file')} disabled={!!busy}>
              {busy === 'file' && <Loader2 size={15} className="animate-spin" />} {tr('Export', '导出')} {f.ext}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
