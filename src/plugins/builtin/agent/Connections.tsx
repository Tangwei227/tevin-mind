import { useEffect, useState, type ReactNode } from 'react'
import { AppWindow, Check, ChevronRight, Copy, ExternalLink, History, Monitor, RefreshCw, Terminal, Unplug } from 'lucide-react'
import { useT } from '../../../i18n'
import { isMac } from '../../../io/env'
import { openExternal } from '../../../io/files'
import { toast } from '../../../state/ui'
import type { ClientId, DesktopHub } from './desktop'
import { HUB_URL, webStatus, type WebLink } from './web'
import type { AgentController } from './controller'
import AgentSettings from './AgentSettings'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="border-t border-line pt-3">
    <h4 className="mb-1 text-[12px] font-semibold text-muted">{title}</h4>
    {children}
  </section>
}

function Toggle({ label, on, change, disabled }: { label: string; on: boolean; change: (on: boolean) => void; disabled?: boolean }) {
  return <label className={'flex min-h-8 items-center justify-between gap-3 py-1 ' + (disabled ? 'opacity-50' : 'cursor-pointer')}>
    {label}
    <span className="relative inline-flex shrink-0">
      <input type="checkbox" role="switch" aria-label={label} className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-default" checked={on} disabled={disabled}
        onChange={e => change(e.target.checked)} />
      <span className="h-5 w-9 rounded-full bg-[var(--line-strong)] transition-colors peer-checked:bg-[var(--accent)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--accent)]" />
      <span className="absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
    </span>
  </label>
}

function Versions() {
  const tr = useT()
  const [rows, setRows] = useState<Awaited<ReturnType<typeof import('../../../sync/desktop').listLocalVersions>>>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const load = async () => {
    setLoading(true)
    setError(false)
    try { setRows(await (await import('../../../sync/desktop')).listLocalVersions()) }
    catch { setError(true) }
    finally { setLoading(false) }
  }
  const restore = async (key: string) => {
    setLoading(true)
    try {
      await (await import('../../../sync/desktop')).restoreLocalVersion(key)
      toast(tr('Copy restored to your library', '已将副本恢复到导图库'), 'success')
    } catch { toast(tr('Could not restore this version', '无法恢复此版本'), 'error') }
    finally { setLoading(false) }
  }
  return <details className="group border-t border-line pt-3" onToggle={e => { if (e.currentTarget.open) void load() }}>
    <summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
      <History size={15} />{tr('Web sync history', 'Web 同步历史')}
      <ChevronRight className="ml-auto transition-transform group-open:rotate-90" size={14} />
    </summary>
    <p className="my-2 text-xs text-muted">{tr('The last 50 local snapshots. Restoring creates a new map.', '保留最近 50 份本地快照。恢复时会创建一张新导图。')}</p>
    {loading && <RefreshCw size={14} className="animate-spin" />}
    {error && <p role="alert">{tr('History unavailable', '暂时无法读取历史')}</p>}
    {!loading && !error && rows.length === 0 && <p className="text-muted">{tr('No snapshots yet', '还没有快照')}</p>}
    {rows.map(v => <div key={v.key} className="flex items-center justify-between gap-3 border-t border-line py-2">
      <div className="min-w-0"><div className="truncate">{v.title}</div>
        <div className="text-xs text-muted">{new Date(v.at).toLocaleString()} {v.conflict && tr('· Conflict', '· 冲突版本')}</div></div>
      <button className="btn bordered shrink-0" disabled={loading} onClick={() => void restore(v.key)}>{tr('Restore copy', '恢复副本')}</button>
    </div>)}
  </details>
}

const clients = [
  ['codex', 'Codex', Terminal], ['claude', 'Claude Code', Terminal], ['cursor', 'Cursor', AppWindow],
] as const
export function DesktopSettings({ hub }: { hub: DesktopHub }) {
  const tr = useT()
  const { status, prefs, error, busy } = hub.useState()
  const [action, setAction] = useState('')
  const [code, setCode] = useState('')
  const [hint, setHint] = useState('')
  const [problem, setProblem] = useState('')
  const working = busy || !!action
  const online = status.devices.filter(d => Date.now() - d.lastSeen < 15000).length

  useEffect(() => {
    const refresh = () => void hub.refresh().catch(() => setProblem(tr('Could not read service status', '无法读取本机服务状态')))
    refresh()
    if (!status.web) return
    const timer = setInterval(refresh, 3000)
    return () => clearInterval(timer)
  }, [hub, status.web, tr])
  useEffect(() => {
    if (!code) return
    const timer = setTimeout(() => setCode(''), 300000)
    return () => clearTimeout(timer)
  }, [code])
  useEffect(() => { setCode('') }, [status.devices.length, status.web])

  const run = async (id: string, work: () => Promise<void>) => {
    if (working) return
    setAction(id)
    setProblem('')
    setHint('')
    try { await work() }
    catch (e) { setProblem(String(e)) }
    finally { setAction('') }
  }
  const setup = (id: ClientId | 'other', label: string) => void run(id, async () => {
    if (await hub.configure(id, label)) setHint(id === 'other'
      ? tr('Configuration copied. Paste it into your MCP client.', '配置已复制，请粘贴到 MCP 客户端。')
      : tr(label + ' configured. Start a new session to connect.', '已配置 ' + label + '，打开新会话即可连接。'))
  })
  const pair = (open: boolean) => void run('pair', async () => {
    const next = await hub.ctx.native!.invoke<string>('hub_pair_code')
    setCode(next)
    if (open) await openExternal(HUB_URL + '/#/pair/' + next)
  })
  const toggle = (key: keyof typeof prefs, label: string, disabled = false) =>
    <Toggle label={label} on={key === 'web' ? status.web : prefs[key]} disabled={working || disabled}
      change={on => void hub.change({ [key]: on })} />
  return <div className="space-y-3 text-[13px] leading-relaxed">
    <section>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-2">
          <span className="font-medium">{tr('MCP service', 'MCP 服务')}</span>
          <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted">
            <span className={'size-2 rounded-full ' + (status.mcp ? 'bg-accent' : 'bg-muted')} />
            {status.mcp ? tr('Running', '运行中') : tr('Stopped', '已停止')}
          </span>
        </div>
        <button className="btn bordered" disabled={working} onClick={() => void hub.change({}, !status.mcp)}>
          {status.mcp ? tr('Stop', '停止') : tr('Start', '启动')}
        </button>
      </div>
      {toggle('auto', tr('Start MCP when the app opens', '启动应用时自动启动 MCP'))}
      {toggle('keepAlive', isMac ? tr('Keep running after closing the window', '关闭窗口后保持运行') : tr('Minimize on close to keep running', '关闭时最小化并保持运行'))}
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
    </section>
    <Section title={tr('Connect an agent', '连接智能体')}>
      {clients.map(([id, label, Icon]) => <div key={id} className="flex items-center justify-between gap-3 py-0.5">
        <span className="flex items-center gap-2"><Icon size={15} className="text-muted" />{label}</span>
        <button className="btn bordered" disabled={working} aria-label={tr('Configure ' + label, '配置 ' + label)}
          onClick={() => setup(id, label)}>{tr('Configure', '一键配置')}</button>
      </div>)}
      <div className="flex items-center justify-between gap-2 py-0.5">
        <span>{tr('Other MCP clients', '其他 MCP 客户端')}</span>
        <button className="btn shrink-0" disabled={working} onClick={() => setup('other', '')}><Copy size={14} />{tr('Copy config', '复制配置')}</button>
      </div>
      {hint && <p className="mt-1 flex items-center gap-2 text-accent" role="status"><Check size={14} />{hint}</p>}
    </Section>
    <Section title={tr('Agent permissions', '智能体访问权限')}>
      {toggle('read', tr('Read the current map', '允许读取当前导图'))}
      {toggle('write', tr('Edit maps', '允许编辑导图'), !prefs.read)}
      {toggle('library', tr('Access all maps', '允许访问整个导图库'), !prefs.read)}
      <p className="mt-1 text-xs leading-relaxed text-muted">{tr('Local MCP clients share these permissions. Map content, including notes, may be sent to their model providers.',
        '本机 MCP 客户端共用这些权限。智能体可能将导图和备注发送给模型服务商。')}</p>
    </Section>
    <Section title={tr('This computer', '本机连接')}>
      {toggle('web', tr('Web sync', 'Web 数据互通'))}
      {status.web && <>
        <div className="my-2 flex flex-wrap gap-2">
          <button className="btn primary" disabled={working} onClick={() => pair(true)}><ExternalLink size={14} />{tr('Open Web app', '打开网页版')}</button>
          <button className="btn bordered" disabled={working} onClick={() => pair(false)}>{tr('Get pairing code', '生成配对码')}</button>
        </div>
        {code && <p className="mb-2 flex flex-wrap items-center gap-2">
          <code className="select-all text-base font-semibold tracking-widest">{code}</code>
          <span className="text-xs text-muted">{tr('Single use · valid for 5 minutes', '仅可使用一次 · 5 分钟内有效')}</span>
        </p>}
        <p className="text-xs leading-relaxed text-muted">{tr('Pair only trusted browsers. Paired browsers sync the entire library, including attachments, templates and display preferences.',
          '请仅配对可信浏览器。配对后双向同步整个导图库、图片、附件、模板和显示偏好。')}</p>
      </>}
      <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs text-muted">
        <span>{tr('Connected browsers', '已连接浏览器')} · {status.web ? online : 0}</span>
        <code>127.0.0.1:{status.port}</code>
      </div>
      {status.devices.map(d => <div className="flex items-center gap-2 py-2" key={d.id}>
        <Monitor size={15} className="shrink-0 text-muted" />
        <div className="min-w-0 grow"><div className="truncate">{d.name}</div><div className="truncate text-xs text-muted">{d.origin}</div></div>
        <button className="btn danger shrink-0" disabled={working} onClick={() => void run('revoke', () => hub.revoke(d.id))}>{tr('Revoke', '撤销授权')}</button>
      </div>)}
    </Section>
    {problem && <p role="alert" className="break-words text-danger">{problem}</p>}
    <Versions />
  </div>
}

export function WebSettings({ link, controller }: { link: WebLink; controller: AgentController }) {
  const tr = useT()
  const { phase, paired, info, code: preset } = link.useState()
  const [showStandalone, setShowStandalone] = useState(() => controller.useState.getState().status !== 'off')
  const [code, setCode] = useState(preset)
  useEffect(() => { setCode(preset) }, [preset])
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : /Firefox\//.test(navigator.userAgent) ? 'Firefox' : 'Safari'
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname) && ['37659', '1420', '4173', '5173'].includes(location.port)
  return <div className="space-y-4 text-[13px] leading-relaxed">
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 font-medium"><Monitor size={16} />{tr('Desktop library', '桌面导图库')}</h4>
        <span className="text-xs text-muted" role="status">{webStatus(phase)}</span>
      </div>
      {paired ? <>
        <p className="mb-2 text-muted">{tr('Changes sync automatically with the desktop app. Offline edits are queued on this device.', '自动与桌面端同步，离线修改会保存在本机并在重连后上传。')}</p>
        <button className="btn bordered" onClick={() => link.disconnect()}><Unplug size={14} />{tr('Disconnect this browser', '断开此浏览器')}</button>
      </> : !local ? <p>{tr('Enable Web sync in the desktop app and choose Open Web app to connect locally.', '在同一台电脑上打开桌面端，开启 Web 数据互通，点击「打开网页版」连接。')}</p>
      : <form onSubmit={e => { e.preventDefault(); if (/^\d{8}$/.test(code)) void link.pair(code, browser) }}>
        <p className="text-muted">{tr('In the desktop app, enable Web sync and generate a code. Pairing merges this browser’s maps, images, attachments and templates with the desktop library in both directions. Desktop display preferences apply first.',
          '在桌面端开启 Web 数据互通并生成配对码。首次连接将双向合并本浏览器与桌面端已有的导图、图片、附件及模板，显示偏好先沿用桌面端。')}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input aria-label={tr('Desktop pairing code', '桌面配对码')} className="field min-w-0 max-w-52 tabular-nums" inputMode="numeric" autoComplete="off"
            placeholder={tr('8-digit code', '8 位配对码')} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0,8))} />
          <button className="btn primary" type="submit" disabled={phase === 'pairing' || code.length !== 8}>{tr('Pair and merge', '配对并合并')}</button>
        </div>
      </form>}
      {info && <p role="status" className="mt-2 break-words text-muted">{info}</p>}
    </section>
    <Versions />
    <details className="border-t border-line pt-3" open={showStandalone} onToggle={e => setShowStandalone(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{tr('Standalone MCP server', '独立 MCP 服务')}</summary>
      <div className="mt-3"><AgentSettings controller={controller} /></div>
    </details>
  </div>
}
