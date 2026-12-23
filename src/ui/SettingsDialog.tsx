import { setLanguage, useLanguage, useT } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { autoCheckEnabled, setAutoCheck, updater, useUpdater } from '../io/updater'
import { askConfirm, toast } from '../state/ui'
import { PluginGallery } from './PluginGallery'
import { registerCaptureShortcut } from '../io/captureShortcut'
import { DEFAULT_SHORTCUT, getInboxName, getShortcut, setInboxName, setShortcut } from '../state/capture'
import { Plug, Blocks, FolderOpen, Moon, Puzzle, Settings2, Sun, Monitor, X } from 'lucide-react'
import { isMac, isTauri } from '../io/env'
import { getSecretStore, setSecretStore, type SecretStore } from '../io/secretStore'
import { forgetPluginEnabled, setPluginEnabled, useRegistry, type PluginRecord } from '../plugins/host'
import { applyTheme, ui, useUi } from '../state/ui'
import { Modal } from './Overlays'

const builtinLabels: Record<string, { name: string; description: string }> = {
  'mindroot.sync': { name: 'Git 同步', description: '将导图备份到私有 Git 仓库，并在多台电脑之间同步。' },
  'mindroot.cloud': { name: '云同步', description: '通过 Mindroot 账号在手机、平板和电脑间同步导图。离线编辑的内容会在联网后合并。' },
  'mindroot.ai': { name: 'AI 助手', description: '根据主题或粘贴的文本创建导图，扩展节点、总结分支、查找遗漏或改写文字。支持兼容 OpenAI 或 Anthropic 的模型，仅发送你提供的文本或选中的分支。' },
  'mindroot.collab': { name: '实时协作', description: '通过自建中继服务器与他人共同编辑导图，离线编辑的内容会在联网后合并。' },
  'mindroot.agent': { name: '智能体与连接', description: '连接本机的 MCP 客户端，在桌面端与浏览器之间同步导图库。' },
}

export function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen)
  if (!open) return null
  return <Inner />
}

function Inner() {
  const tr = useT()
  const tab = useUi((s) => s.settingsTab)
  const panels = useRegistry((s) => s.panels)
  const active = tab === 'general' || tab === 'plugins' || panels.some((p) => p.pluginId === tab) ? tab : 'general'
  const nav = (id: string, label: string, icon: React.ReactNode) => (
    <button key={id} onClick={() => ui.setSettings(true, id)} aria-current={active === id ? 'page' : undefined}
      className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-[13px] sm:w-full ${active === id ? 'bg-active text-accent' : 'hover:bg-hover'}`}>
      {icon} <span className="truncate">{label}</span>
    </button>
  )
  const panel = panels.find((p) => p.pluginId === active)
  // on a phone the sections are a row that scrolls sideways: keep the open one in view
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' })
  }, [active])

  return (
    <Modal onClose={() => ui.setSettings(false)} label={tr('Settings', '设置')} width={860} top="7vh">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">{tr('Settings', '设置')}</h2>
        <button className="btn icon" aria-label={tr('Close', '关闭')} onClick={() => ui.setSettings(false)}><X size={16} /></button>
      </div>
      <div className="grid min-h-[420px] max-h-[74vh] sm:grid-cols-[210px_1fr]">
        {/* a phone: one row of tabs that scrolls sideways, so the panel gets the screen; wider: a column */}
        <nav ref={navRef} className="flex gap-1 overflow-x-auto border-b border-line p-2 sm:block sm:space-y-0.5 sm:overflow-x-visible sm:overflow-y-auto sm:border-b-0 sm:border-r sm:p-2.5" aria-label={tr('Settings sections', '设置分类')}>
          {nav('general', tr('General', '通用'), <Settings2 size={15} />)}
          {panels.filter(p => p.pluginId === 'mindroot.agent').map(p => nav(p.pluginId, tr(p.title, '智能体与连接'), <Plug size={15} />))}
          {nav('plugins', tr('Plugins', '插件'), <Blocks size={15} />)}
          {panels.some(p => p.pluginId !== 'mindroot.agent') && <div className="label hidden px-2.5 pb-1 pt-3 sm:block">{tr('Plugin settings', '插件设置')}</div>}
          {panels.filter(p => p.pluginId !== 'mindroot.agent').map((p) => nav(p.pluginId, tr(p.title, builtinLabels[p.pluginId]?.name ?? p.title), <Puzzle size={15} />))}
        </nav>
        <div className="min-w-0 overflow-y-auto p-5" key={active}>
          {active === 'general' && <General />}
          {active === 'plugins' && <Plugins />}
          {panel && (
            <div>
              <h3 className="mb-4 text-[15px] font-semibold">{tr(panel.title, builtinLabels[panel.pluginId]?.name ?? panel.title)}</h3>
              {panel.render()}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

function General() {
  const tr = useT()
  const language = useLanguage()
  const mode = useUi((s) => s.themeMode)
  const opts = [['light', tr('Light', '浅色'), Sun], ['dark', tr('Dark', '深色'), Moon], ['system', tr('System', '跟随系统'), Monitor]] as const
  return (
    <div className="space-y-6">
      <section>
        <div className="label mb-2">{tr('Appearance', '外观')}</div>
        <div className="seg">
          {opts.map(([id, label, Icon]) => (
            <button key={id} className={mode === id ? 'on' : ''} onClick={() => applyTheme(id)}><Icon size={13} className="mr-1 inline" /> {label}</button>
          ))}
        </div>
      </section>
      <section>
        <div className="label mb-2" id="language-label">{tr('Language', '语言')}</div>
        <div className="seg" role="group" aria-labelledby="language-label">
          <button lang="en" aria-pressed={language === 'en'} className={language === 'en' ? 'on' : ''} onClick={() => setLanguage('en')}>English</button>
          <button lang="zh-CN" aria-pressed={language === 'zh'} className={language === 'zh' ? 'on' : ''} onClick={() => setLanguage('zh')}>简体中文</button>
        </div>
      </section>
      <section>
        <div className="label mb-2">{tr('Keyboard', '键盘')}</div>
        <button className="btn bordered" onClick={() => { ui.setSettings(false); ui.setHelp(true) }}>{tr('Customize shortcuts', '自定义快捷键')}</button>
      </section>
      {isTauri && <UpdateSettings />}
      {isTauri && <CaptureSettings />}
      {isTauri && <SecretSettings />}
    </div>
  )
}

/** Check for a new version, install it, and restart. Updates are signed; anything else is refused. */
function UpdateSettings() {
  const tr = useT()
  const { state, current } = useUpdater()
  const [auto, setAuto] = useState(autoCheckEnabled())
  useEffect(() => {
    void updater.load()
  }, [])
  const busy = state.kind === 'checking' || state.kind === 'downloading'
  return (
    <section>
      <div className="label mb-2">{tr('Updates', '更新')}</div>
      <p className="mb-2.5 text-[12.5px] text-muted">{tr(`You have Mindroot ${current || '…'}.`, `当前版本为 Mindroot ${current || '…'}。`)}</p>
      <div className="flex flex-wrap items-center gap-2.5">
        {state.kind === 'available' ? (
          <button className="btn primary" onClick={() => void updater.install()}>{tr(`Install version ${state.version}`, `安装版本 ${state.version}`)}</button>
        ) : state.kind === 'ready' ? (
          <button className="btn primary" onClick={() => void updater.restart()}>{tr('Restart to finish the update', '重启并完成更新')}</button>
        ) : (
          <button className="btn bordered" disabled={busy} onClick={() => void updater.check()}>{state.kind === 'checking' ? tr('Checking…', '正在检查…') : tr('Check for updates', '检查更新')}</button>
        )}
        <label className="flex cursor-pointer items-center gap-2 text-[12.5px]">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={auto} onChange={(e) => { setAuto(e.target.checked); setAutoCheck(e.target.checked) }} />
          {tr('Check when Mindroot starts', '启动 Mindroot 时检查更新')}
        </label>
      </div>
      <div className="mt-2.5 text-[12.5px]" role="status" aria-live="polite" data-testid="update-status">
        {state.kind === 'uptodate' && tr('You have the latest version.', '已是最新版本。')}
        {state.kind === 'available' && (
          <div>
            <b>{tr(`Version ${state.version} is available.`, `发现新版本 ${state.version}。`)}</b>
            {state.notes && <p className="mt-1 whitespace-pre-wrap text-muted" dir="auto">{state.notes}</p>}
          </div>
        )}
        {state.kind === 'downloading' && tr(`Downloading… ${state.percent}%`, `正在下载… ${state.percent}%`)}
        {state.kind === 'ready' && tr(`Version ${state.version} is installed. Restart to use it.`, `已安装版本 ${state.version}，重启后生效。`)}
        {state.kind === 'error' && <span style={{ color: 'var(--danger)' }}>{state.message}</span>}
      </div>
    </section>
  )
}

/** Where API keys and relay secrets are kept: a private file (no password dialog) or the system keychain. */
function SecretSettings() {
  const tr = useT()
  const [mode, setMode] = useState<SecretStore | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void getSecretStore().then(setMode).catch((e) => setError(String(e instanceof Error ? e.message : e)))
  }, [])
  const change = async (next: SecretStore) => {
    if (next === mode || busy) return
    setBusy(true)
    setError('')
    try {
      await setSecretStore(next)
      setMode(next)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  const opts: [SecretStore, string][] = [['file', tr('App file', '应用文件')], ['keychain', tr('System keychain', '系统钥匙串')]]
  return (
    <section>
      <div className="label mb-2">{tr('Secret keys', '密钥存储')}</div>
      <p className="mb-2.5 text-[12.5px] text-muted">{tr('Where Mindroot keeps your API keys and relay secrets. They never go into a map or into Git.', '选择 API 密钥和中继服务器密钥的存储位置。密钥不会写入导图或 Git。')}</p>
      <div className="seg" role="radiogroup" aria-label={tr('Place for secret keys', '密钥存储位置')}>
        {opts.map(([id, label]) => (
          <button key={id} role="radio" aria-checked={mode === id} disabled={busy || mode === null} className={mode === id ? 'on' : ''} onClick={() => void change(id)}>{label}</button>
        ))}
      </div>
      <p className="mt-2.5 text-[12.5px] text-muted" role="status" aria-live="polite" data-testid="secret-store-status">
        {error ? <span style={{ color: 'var(--danger)' }}>{error}</span>
          : mode === 'file' ? tr('A file in the app data folder that only your user account can read. There is no password dialog.', '密钥保存在应用数据文件夹中，仅当前用户可读取，无需输入密码。')
          : mode === 'keychain' ? (isMac
            ? tr('The macOS keychain. macOS asks for your password after each update of Mindroot, because the app is not signed by Apple yet.', '使用 macOS 钥匙串。由于 Mindroot 尚未获得 Apple 签名，每次更新后系统都会要求输入密码。')
            : tr('The keychain of your system.', '使用系统钥匙串。'))
          : '…'}
      </p>
    </section>
  )
}

/** Quick capture: the system-wide shortcut and the name of the map that collects the notes. */
function CaptureSettings() {
  const tr = useT()
  const [shortcut, setShortcutText] = useState(getShortcut())
  const [inbox, setInbox] = useState(getInboxName())
  const [applied, setApplied] = useState<boolean | null>(null)
  const apply = async () => {
    const ok = await registerCaptureShortcut(shortcut.trim() || DEFAULT_SHORTCUT)
    if (ok) {
      setShortcut(shortcut)
      setApplied(true)
    } else {
      await registerCaptureShortcut(getShortcut()) // put the old one back
      setApplied(false)
    }
  }
  return (
    <section>
      <div className="label mb-2">{tr('Quick capture', '快速记录')}</div>
      <p className="mb-2.5 text-[12.5px] text-muted">{tr('A small window opens from anywhere on your computer. Type a thought, press Enter, and it is added to one map.', '在任意应用中按下快捷键，即可打开速记窗口。输入想法，按回车键保存到指定导图。')}</p>
      <div className="grid gap-2.5 sm:grid-cols-[1fr_auto]">
        <label className="text-[12.5px]">
          <span className="mb-1 block text-muted">{tr('Shortcut, for example Alt+Shift+Space or CommandOrControl+Shift+N', '快捷键，例如 Alt+Shift+Space 或 CommandOrControl+Shift+N')}</span>
          <input className="field" aria-label={tr('Capture shortcut', '速记快捷键')} value={shortcut} spellCheck={false} onChange={(e) => { setShortcutText(e.target.value); setApplied(null) }} />
        </label>
        <button className="btn bordered self-end" onClick={() => void apply()}>{tr('Apply', '应用')}</button>
      </div>
      <label className="mt-2.5 block text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('Map that collects the notes', '接收速记内容的导图')}</span>
        <input className="field" aria-label={tr('Inbox map name', '收件箱导图名称')} dir="auto" value={inbox} onChange={(e) => { setInbox(e.target.value); setInboxName(e.target.value) }} />
      </label>
      {applied !== null && (
        <p className="mt-2 text-[12.5px]" role="status" style={{ color: applied ? undefined : 'var(--danger)' }}>
          {applied ? tr(`Press ${getShortcut()} anywhere to capture a thought.`, `在任意应用中按 ${getShortcut()} 即可快速记录想法。`)
            : tr('That shortcut is not valid or another app uses it. The old one still works.', '此快捷键无效或已被其他应用占用，原快捷键仍可使用。')}
        </p>
      )}
    </section>
  )
}

function Plugins() {
  const tr = useT()
  const plugins = useRegistry((s) => s.plugins)
  const [path, setPath] = useState('')
  useEffect(() => {
    if (!isTauri) return
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke<string>('plugins_path').then(setPath).catch(() => {}))
  }, [])
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted">{tr('Plugins add commands, status chips and settings. Built-in plugins use the same plugin API as the ones you install.', '插件可以添加命令、状态指示和设置项。内置插件与自行安装的插件使用相同的接口。')}</p>
      <ul className="space-y-2">
        {plugins.map((p) => <PluginRow key={p.manifest.id} p={p} />)}
      </ul>
      <PluginGallery />
      {isTauri && (
        <div className="rounded-xl border border-dashed border-[var(--line-strong)] p-3.5 text-[12.5px] text-muted">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-ink"><FolderOpen size={14} /> {tr('Install a plugin', '安装插件')}</div>
          {tr('Put its folder (with manifest.json and index.js) here, then restart Mindroot:', '将包含 manifest.json 和 index.js 的插件文件夹放到以下位置，然后重启 Mindroot。')}
          <code className="mt-1 block break-all text-ink">{path || '…'}</code>
          {tr('Installed plugins start switched off. They run with full access to the app, so only enable code you trust.', '新安装的插件默认关闭。插件可完全访问应用，请仅启用你信任的插件。')}
        </div>
      )}
    </div>
  )
}

function PluginRow({ p }: { p: PluginRecord }) {
  const tr = useT()
  const builtin = p.builtin ? builtinLabels[p.manifest.id] : undefined
  const name = tr(p.manifest.name, builtin?.name ?? p.manifest.name)
  const on = p.state === 'active'
  const hasNative = p.manifest.permissions?.includes('native')
  return (
    <li className="flex items-start gap-3 rounded-xl border border-line p-3.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13.5px] font-semibold">{name}</span>
          <span className="text-[11.5px] text-muted">v{p.manifest.version}</span>
          {p.builtin ? <Tag>{tr('built-in', '内置')}</Tag> : <Tag>{tr('installed', '已安装')}</Tag>}
          {hasNative && <Tag title={tr("Can call the app's native commands (files, Git)", '可调用应用原生命令（文件、Git）')}>{tr('native access', '原生权限')}</Tag>}
        </div>
        {p.manifest.description && <p className="mt-0.5 text-[12.5px] leading-snug text-muted">{tr(p.manifest.description, builtin?.description ?? p.manifest.description)}</p>}
        {p.state === 'error' && <p className="mt-1 text-[12.5px] text-danger" role="alert">{tr('Could not start: ', '启动失败：')}{p.error}</p>}
        {!p.builtin && isTauri && (
          <button className="mt-1.5 text-[12px] text-muted hover:text-ink" onClick={async () => {
            if (!(await askConfirm({ title: tr(`Remove ${p.manifest.name}?`, `移除 ${p.manifest.name}？`), body: tr('Its folder is deleted. Restart Mindroot to finish.', '插件文件夹将被删除。请重启 Mindroot 以完成移除。'), confirmLabel: tr('Remove', '移除'), danger: true }))) return
            try {
              const { invoke } = await import('@tauri-apps/api/core')
              await invoke('plugin_uninstall', { id: p.manifest.id })
              await forgetPluginEnabled(p.manifest.id) // a plugin installed again later starts switched off
              toast(tr(`${p.manifest.name} removed. Restart Mindroot to finish.`, `已移除 ${p.manifest.name}。请重启 Mindroot 以完成操作。`), 'success')
            } catch (e) {
              toast(tr('Could not remove it: ', '移除失败：') + (e instanceof Error ? e.message : e), 'error')
            }
          }}>{tr('Remove', '移除')}</button>
        )}
      </div>
      <label className="relative mt-0.5 inline-flex shrink-0 cursor-pointer items-center" title={on ? tr('Turn off', '关闭') : tr('Turn on', '开启')}>
        <input type="checkbox" role="switch" className="peer sr-only" checked={on} disabled={p.state === 'error' && !p.builtin} onChange={(e) => void setPluginEnabled(p.manifest.id, e.target.checked)} aria-label={tr(`${p.manifest.name} enabled`, `启用${name}`)} />
        <span className="h-5 w-9 rounded-full bg-[var(--line-strong)] transition-colors peer-checked:bg-[var(--accent)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--accent)]" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
      </label>
    </li>
  )
}

const Tag = ({ children, title }: { children: React.ReactNode; title?: string }) => (
  <span title={title} className="rounded-md bg-hover px-1.5 py-0.5 text-[11px] text-muted">{children}</span>
)
