import { useState } from 'react'
import { AlertTriangle, Check, CloudOff, GitBranch, Loader2, RefreshCw, Unplug } from 'lucide-react'
import { ago } from '../../../ui/time'
import { getController, isValidRemote } from './controller'
import { useSync } from './state'
import { useT } from '../../../i18n'
import { syncSummary } from '../syncSummary'

const field = 'flex flex-col gap-1.5'
const hint = 'text-[12px] leading-snug text-muted'

export function SyncPanel({ desktop }: { desktop: boolean }) {
  const tr = useT()
  const s = useSync()
  const c = getController()
  const [url, setUrl] = useState(s.settings.remoteUrl)
  const [branch, setBranch] = useState(s.settings.branch)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  if (!desktop)
    return <p className="text-[13px] text-muted">{tr('Git sync runs in the desktop app. Your maps in this browser are not synced.', 'Git 同步仅在桌面版可用。浏览器中的导图不会通过 Git 同步。')}</p>
  if (!c) return <Loader2 className="animate-spin text-muted" />
  if (s.gitMissing)
    return (
      <div className="flex gap-3 rounded-xl border border-[var(--danger)] p-3 text-[13px]">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-danger" />
        <div>
          <div className="font-medium">{tr('Git is not installed', '尚未安装 Git')}</div>
          <p className={hint}>{tr('Install Git (for example with ', '可运行 ')}<code>brew install git</code>{tr(' or from git-scm.com), then restart Mindroot.', ' 或从 git-scm.com 安装 Git，然后重启 Mindroot。')}</p>
        </div>
      </div>
    )

  const connected = s.settings.enabled && !!s.settings.remoteUrl
  const dirty = url.trim() !== s.settings.remoteUrl || branch.trim() !== s.settings.branch

  const connect = async () => {
    setFormError(null)
    setBusy(true)
    try {
      await c.connect(url, branch)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <StatusCard />

      <section className="space-y-3">
        <div className="label">{tr('Repository', '仓库')}</div>
        <label className={field}>
          <span className="text-[13px] font-medium">{tr('Git address', 'Git 地址')}</span>
          <input className="field" value={url} spellCheck={false} placeholder="git@github.com:you/your-vault.git" onChange={(e) => setUrl(e.target.value)} />
          <span className={hint}>{tr('Use a private repository. Mindroot uses the Git login you already have (an SSH key, or ', '请使用私有仓库。Mindroot 会使用已有的 Git 凭据，可使用 SSH 密钥，或运行 ')}<code>gh auth setup-git</code>{tr(' for https).', ' 配置 HTTPS。')}</span>
        </label>
        <label className={field}>
          <span className="text-[13px] font-medium">{tr('Branch', '分支')}</span>
          <input className="field" style={{ maxWidth: 200 }} value={branch} spellCheck={false} onChange={(e) => setBranch(e.target.value)} />
        </label>
        {formError && <p className="text-[12.5px] text-danger" role="alert">{formError}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn primary" disabled={busy || !url.trim() || !isValidRemote(url) || (connected && !dirty)} onClick={connect}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <GitBranch size={15} />} {connected ? tr('Save and sync', '保存并同步') : tr('Connect and sync', '连接并同步')}
          </button>
          {connected && (
            <>
              <button className="btn bordered" disabled={s.phase === 'syncing'} onClick={() => void c.sync('manual')}>
                <RefreshCw size={15} className={s.phase === 'syncing' ? 'animate-spin' : ''} /> {tr('Sync now', '立即同步')}
              </button>
              <button className="btn" onClick={() => void c.disconnect()}><Unplug size={15} /> {tr('Turn off', '关闭同步')}</button>
            </>
          )}
        </div>
        {s.vaultPath && <p className={hint}>{tr('Your maps live in ', '导图保存位置 ')}<code className="break-all">{s.vaultPath}</code></p>}
      </section>

      <section className="space-y-3">
        <div className="label">{tr('Automatic sync', '自动同步')}</div>
        <label className="flex items-center justify-between gap-4 text-[13px]">
          <span>{tr('Sync on a timer', '定时同步')}</span>
          <select className="field" style={{ width: 'auto', padding: '4px 8px' }} value={s.settings.intervalMin} disabled={!connected} onChange={(e) => void c.saveSettings({ intervalMin: Number(e.target.value) })}>
            <option value={0}>{tr('Never', '从不')}</option>
            <option value={1}>{tr('Every minute', '每分钟')}</option>
            <option value={5}>{tr('Every 5 minutes', '每 5 分钟')}</option>
            <option value={15}>{tr('Every 15 minutes', '每 15 分钟')}</option>
            <option value={30}>{tr('Every 30 minutes', '每 30 分钟')}</option>
          </select>
        </label>
        <Check_ label={tr('Sync about 30 seconds after I stop editing', '停止编辑约 30 秒后同步')} checked={s.settings.onChange} disabled={!connected} onChange={(v) => void c.saveSettings({ onChange: v })} />
        <Check_ label={tr('Sync when I close Mindroot', '关闭 Mindroot 时同步')} checked={s.settings.onQuit} disabled={!connected} onChange={(v) => void c.saveSettings({ onQuit: v })} />
        <p className={hint}>{tr('Two devices can edit the same map. Mindroot merges their changes idea by idea. If both change the same text, the newer edit wins and you see a message. Nothing is deleted without a trace: every sync is a Git commit you can go back to.', '可在两台设备上编辑同一张导图。Mindroot 会逐个节点合并更改。如果两台设备修改了同一段文字，会保留较新的内容并提醒你。每次同步都会生成一条可回退的 Git 提交记录。')}</p>
      </section>
    </div>
  )
}

function Check_({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange(v: boolean): void }) {
  return (
    <label className={`flex cursor-pointer items-center gap-2.5 text-[13px] ${disabled ? 'opacity-50' : ''}`}>
      <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

function StatusCard() {
  const tr = useT()
  const s = useSync()
  let icon = <CloudOff size={18} className="text-muted" />
  let title = tr('Not connected', '未连接')
  let body = tr('Connect a private Git repository to back up your maps and use them on more than one computer.', '连接私有 Git 仓库，备份导图并在多台电脑间同步。')
  if (s.phase === 'syncing') {
    icon = <Loader2 size={18} className="animate-spin text-accent" />
    title = tr('Syncing…', '正在同步…')
    body = tr('Talking to the repository.', '正在与仓库通信。')
  } else if (s.phase === 'error') {
    icon = <AlertTriangle size={18} className="text-danger" />
    title = tr('Last sync failed', '上次同步失败')
    body = s.error ?? tr('Unknown error', '未知错误')
  } else if (s.phase === 'idle') {
    icon = <Check size={18} className="text-accent" />
    title = s.lastSyncAt ? tr('Synced ', '上次同步于') + ago(s.lastSyncAt) : tr('Connected', '已连接')
    body = syncSummary(s.lastResult)
  }
  return (
    <div className="flex gap-3 rounded-xl border border-line bg-hover p-3.5" style={s.phase === 'error' ? { borderColor: 'var(--danger)' } : undefined} aria-live="polite">
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold">{title}</div>
        <p className="text-[12.5px] leading-snug text-muted">{body}</p>
      </div>
    </div>
  )
}
