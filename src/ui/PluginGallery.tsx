import { useT } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Download, Loader2, RefreshCw } from 'lucide-react'
import { isTauri } from '../io/env'
import { DEFAULT_INDEX_URL, entryState, parseIndex, type GalleryEntry } from '../plugins/gallery'
import { forgetPluginEnabled, netRequest, useRegistry } from '../plugins/host'
import { toast } from '../state/ui'

const URL_KEY = 'mr.gallery.url'

const readUrl = () => {
  try {
    return localStorage.getItem(URL_KEY)?.trim() || DEFAULT_INDEX_URL
  } catch {
    return DEFAULT_INDEX_URL
  }
}

/** Browse the published plugins and install them (desktop app). Every download is checked against the SHA-256 in the list. */
export function PluginGallery() {
  const tr = useT()
  const permissionHelp = {
    native: tr("Can call the app's native commands (files, Git)", '可调用应用原生命令（文件、Git）'),
    net: tr('Can make network requests', '可发起网络请求'),
    secrets: tr('Can store secrets such as API keys on this computer', '可在此电脑上存储 API 密钥等敏感信息'),
  }
  const permissionLabels = { native: '原生权限', net: '网络', secrets: '密钥' }
  const installed = useRegistry((s) => s.plugins)
  const [url, setUrl] = useState(readUrl())
  const [entries, setEntries] = useState<GalleryEntry[] | null>(null)
  const [skipped, setSkipped] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [restart, setRestart] = useState(false)

  const load = useCallback(async (from: string) => {
    setLoading(true)
    setError('')
    try {
      const res = await netRequest({ url: from, method: 'GET', timeoutMs: 20_000 })
      if (res.status !== 200) throw new Error(tr(`The list could not be loaded (the server answered ${res.status})`, `无法加载列表，服务器返回 ${res.status}`))
      const r = parseIndex(res.body)
      setEntries(r.entries)
      setSkipped(r.skipped)
    } catch (e) {
      setEntries(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [tr])

  useEffect(() => {
    void load(url)
    // load once when the tab opens; the refresh button reloads on demand
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const install = async (e: GalleryEntry) => {
    setBusy(e.id)
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      // the zip must be this plugin and ask for nothing beyond the permissions shown in this list
      await invoke<string>('plugin_install', { url: e.url, sha256: e.sha256, id: e.id, permissions: e.permissions })
      // a new plugin, or one that now asks for more, must be switched on again on purpose
      const have = installed.find((p) => p.manifest.id === e.id)
      if (!have || e.permissions.some((p) => !(have.manifest.permissions ?? []).includes(p))) await forgetPluginEnabled(e.id)
      setRestart(true)
      toast(tr(`${e.name} installed. Restart Mindroot, then switch it on.`, `已安装 ${e.name}，重启 Mindroot 后即可启用。`), 'success')
    } catch (err) {
      toast(tr(`Could not install ${e.name}: `, `无法安装 ${e.name}：`) + (err instanceof Error ? err.message : String(err)), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label={tr('Plugin gallery', '插件库')} className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">{tr('Browse plugins', '浏览插件')}</h3>
        <button className="btn icon" aria-label={tr('Reload the list', '刷新列表')} title={tr('Reload the list', '刷新列表')} onClick={() => void load(url)} disabled={loading}>
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
        </button>
      </div>
      {error && <p className="text-[12.5px]" style={{ color: 'var(--danger)' }} role="alert">{error}</p>}
      {entries && entries.length === 0 && !error && <p className="text-[12.5px] text-muted">{tr('The list has no plugins yet.', '暂无可用插件。')}</p>}
      {restart && <p className="rounded-lg bg-hover px-3 py-2 text-[12.5px]" role="status">{tr('Restart Mindroot to use what you installed. New plugins start switched off.', '请重启 Mindroot 以使用新安装的插件。新插件默认关闭。')}</p>}
      <ul className="space-y-2">
        {(entries ?? []).map((e) => {
          const state = entryState(e, installed.map((p) => ({ id: p.manifest.id, version: p.manifest.version })))
          return (
            <li key={e.id} data-gallery-entry={e.id} className="flex items-start gap-3 rounded-xl border border-line p-3.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] font-semibold">{e.name}</span>
                  <span className="text-[11.5px] text-muted">v{e.version}{e.author ? ` · ${e.author}` : ''}</span>
                  {e.permissions.map((p) => <span key={p} title={permissionHelp[p]} data-permission={p} className="rounded-md bg-hover px-1.5 py-0.5 text-[11px] text-muted">{tr(p, permissionLabels[p])}</span>)}
                </div>
                {e.description && <p className="mt-0.5 text-[12.5px] leading-snug text-muted" dir="auto">{e.description}</p>}
              </div>
              {state === 'installed' ? (
                <span className="mt-1 shrink-0 text-[12.5px] text-muted">{tr('Installed', '已安装')}</span>
              ) : (
                <button className="btn bordered shrink-0" disabled={!isTauri || busy !== null} title={isTauri ? undefined : tr('Installing plugins needs the desktop app', '安装插件需要使用桌面版')} onClick={() => void install(e)}>
                  {busy === e.id ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} {state === 'update' ? tr('Update', '更新') : tr('Install', '安装')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {skipped > 0 && <p className="text-[12px] text-muted">{tr(`${skipped} ${skipped === 1 ? 'entry was' : 'entries were'} skipped because ${skipped === 1 ? 'it is' : 'they are'} not valid.`, `已跳过 ${skipped} 个无效条目。`)}</p>}
      <label className="block text-[12px] text-muted">
        <span className="mb-1 block">{tr('List address', '列表地址')}</span>
        <input className="field" aria-label={tr('Gallery list address', '插件列表地址')} value={url} spellCheck={false}
          onChange={(e) => { setUrl(e.target.value); try { localStorage.setItem(URL_KEY, e.target.value.trim()) } catch { /* ignore */ } }}
          onBlur={() => void load(url)} />
      </label>
      <p className="text-[11.5px] text-muted">{tr('Plugins run with full access to the app. Install only ones you trust. Every download is checked against the checksum in the list.', '插件可完全访问应用，请仅安装你信任的插件。每次下载都会根据列表中的校验值验证文件。')}</p>
    </section>
  )
}
