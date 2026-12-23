import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Cloud, CloudOff, CreditCard, KeyRound, Loader2, LogIn, LogOut, Mail, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { askConfirm } from '../../../state/ui'
import { useLibrary } from '../../../state/library'
import { ago } from '../../../ui/time'
import { getCloudController } from './controller'
import { formatBytes, formatLimit, percent } from './format'
import { DEFAULT_SERVER, parseLinkToken, useCloud } from './state'
import { useT } from '../../../i18n'
import { syncSummary } from '../syncSummary'

const field = 'flex flex-col gap-1.5'
const hint = 'text-[12px] leading-snug text-muted'

export function CloudPanel() {
  const tr = useT()
  const s = useCloud()
  const c = getCloudController()
  if (!s.loaded || !c) return <Loader2 className="animate-spin text-muted" aria-label={tr('Loading', '加载中')} />

  const signedIn = s.user !== null && s.phase !== 'signed-out' && s.settings.enabled
  return (
    <div className="space-y-6">
      <StatusCard />
      {signedIn ? <Account /> : <SignIn />}
      <p className={hint}>
        {tr('Cloud sync keeps your maps on the Mindroot server, so you can use them on every device. The server can read them. If you want your maps only on your own computers, use Git sync, or keep the maps on this device.', '云同步将导图保存在 Mindroot 服务器上，方便你在不同设备上使用。服务器可以读取导图内容。如果只想把导图保存在自己的电脑上，请使用 Git 同步，或仅将导图保存在当前设备上。')}
      </p>
    </div>
  )
}

function StatusCard() {
  const tr = useT()
  const s = useCloud()
  let icon = <CloudOff size={18} className="text-muted" />
  let title = tr('Not signed in', '尚未登录')
  let body = tr('Sign in to keep your maps in step on your phone, your tablet and your computers. Your maps still work without it.', '登录后可在手机、平板和电脑间同步导图。无需登录也能正常使用导图。')
  let danger = false
  if (s.phase === 'signed-out') {
    icon = <LogIn size={18} className="text-danger" />
    title = tr('Sign in again', '重新登录')
    body = s.error ?? tr('Your session ended. Sign in to go on syncing. Nothing on this device was changed.', '登录已过期，请重新登录以继续同步。此设备上的内容未发生更改。')
    danger = true
  } else if (s.phase === 'syncing') {
    icon = <Loader2 size={18} className="animate-spin text-accent" />
    title = tr('Syncing…', '正在同步…')
    body = tr('Talking to the server.', '正在与服务器通信。')
  } else if (s.phase === 'error') {
    icon = <AlertTriangle size={18} className="text-danger" />
    title = tr('Last sync failed', '上次同步失败')
    body = s.error ?? tr('Unknown error', '未知错误')
    danger = true
  } else if (s.phase === 'idle') {
    icon = <Check size={18} className="text-accent" />
    title = s.lastSyncAt ? tr('Synced ', '上次同步于') + ago(s.lastSyncAt) : tr('Connected', '已连接')
    body = syncSummary(s.lastResult)
  }
  return (
    <div className="flex gap-3 rounded-xl border border-line bg-hover p-3.5" style={danger ? { borderColor: 'var(--danger)' } : undefined} aria-live="polite">
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold">{title}</div>
        <p className="text-[12.5px] leading-snug text-muted">{body}</p>
      </div>
    </div>
  )
}

function SignIn() {
  const tr = useT()
  const s = useCloud()
  const c = getCloudController()!
  const [email, setEmail] = useState('')
  const [pasted, setPasted] = useState('')
  const [server, setServer] = useState(s.settings.serverUrl)
  const [serverError, setServerError] = useState<string | null>(null)
  const token = parseLinkToken(pasted)

  const saveServer = async () => {
    const v = server.trim().replace(/\/+$/, '')
    if (!/^https:\/\/[^\s/]+(:\d+)?$/i.test(v) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(v)) {
      return setServerError(tr('Enter the address like https://sync.example.org (plain http works for localhost only).', '请输入类似 https://sync.example.org 的地址。只有 localhost 可以使用 HTTP。'))
    }
    setServerError(null)
    await c.saveSettings({ serverUrl: v })
  }

  return (
    <div className="space-y-6">
      {s.linkSentTo ? (
        <section className="space-y-3" aria-labelledby="cloud-link-title">
          <div className="label" id="cloud-link-title">{tr('Check your email', '请查收邮件')}</div>
          <p className="text-[13px]">{tr('We sent a sign-in link to ', '登录链接已发送至 ')}<b className="break-all">{s.linkSentTo}</b>{tr('. It works one time and expires in 15 minutes.', '。链接仅可使用一次，15 分钟内有效。')}</p>
          <p className={hint}>{tr('Open the link in this browser to sign in. In the desktop app, copy the link from the email and paste it here.', '在当前浏览器中打开链接即可登录。如果使用桌面版，请复制邮件中的链接并粘贴到此处。')}</p>
          <label className={field}>
            <span className="text-[13px] font-medium">{tr('Sign-in link', '登录链接')}</span>
            <input className="field" value={pasted} spellCheck={false} autoComplete="off" placeholder="https://mindroot.app/app/#/auth/…" onChange={(e) => setPasted(e.target.value)} />
          </label>
          {pasted.trim() && !token && <p className="text-[12.5px] text-danger" role="alert">{tr('This does not look like a sign-in link. Copy the whole link from the email.', '登录链接无效，请从邮件中复制完整链接。')}</p>}
          {s.authError && <p className="text-[12.5px] text-danger" role="alert">{s.authError}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn primary" disabled={s.busy || !token} onClick={() => token && void c.signInWithLink(token)}>
              {s.busy ? <Loader2 size={15} className="animate-spin" /> : <LogIn size={15} />} {tr('Sign in', '登录')}
            </button>
            <button className="btn" disabled={s.busy} onClick={() => { useCloud.setState({ linkSentTo: null, authError: null }); setPasted('') }}>{tr('Use another email', '使用其他邮箱')}</button>
          </div>
        </section>
      ) : (
        <section className="space-y-3">
          <div className="label">{tr('Sign in', '登录')}</div>
          <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void c.requestLink(email) }}>
            <label className={field}>
              <span className="text-[13px] font-medium">{tr('Email', '邮箱')}</span>
              <input className="field" type="email" value={email} autoComplete="email" inputMode="email" spellCheck={false} placeholder="you@example.com" onChange={(e) => setEmail(e.target.value)} />
              <span className={hint}>{tr('We email you a link. No password to remember. A new account is made the first time.', '我们会通过邮件发送登录链接，无需密码。首次登录时将自动创建账号。')}</span>
            </label>
            {s.authError && <p className="text-[12.5px] text-danger" role="alert">{s.authError}</p>}
            <button className="btn primary" type="submit" disabled={s.busy || !email.trim()}>
              {s.busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} {tr('Send sign-in link', '发送登录链接')}
            </button>
          </form>
          {c.passkeysAvailable && (
            <div className="space-y-2 border-t border-line pt-4">
              <button className="btn bordered" disabled={s.busy} onClick={() => void c.signInWithPasskey()}>
                <KeyRound size={15} /> {tr('Sign in with a passkey', '使用通行密钥登录')}
              </button>
              <p className={hint}>{tr('Use the fingerprint, face or screen lock of this device. It works once you have added a passkey to your account.', '为账号添加通行密钥后，即可通过本设备的指纹、面容或锁屏密码登录。')}</p>
            </div>
          )}
        </section>
      )}

      <details className="group rounded-xl border border-line p-3.5">
        <summary className="cursor-pointer select-none text-[13px] font-medium">{tr('Advanced: use another server', '高级设置 · 使用其他服务器')}</summary>
        <div className="mt-3 space-y-3">
          <label className={field}>
            <span className="text-[13px] font-medium">{tr('Server address', '服务器地址')}</span>
            <input className="field" value={server} spellCheck={false} placeholder={DEFAULT_SERVER} onChange={(e) => setServer(e.target.value)} />
            <span className={hint}>{tr(`The Mindroot server is ${DEFAULT_SERVER}. Only change this if your organisation runs its own Mindroot server. Changing the address signs this device out of cloud sync: a sign-in belongs to one server.`, `Mindroot 默认服务器为 ${DEFAULT_SERVER}。只有在组织自建了 Mindroot 服务器时才需要修改。登录仅对当前服务器有效，更改地址会使此设备退出云同步账号。`)}</span>
          </label>
          {serverError && <p className="text-[12.5px] text-danger" role="alert">{serverError}</p>}
          <button className="btn bordered" disabled={server.trim().replace(/\/+$/, '') === s.settings.serverUrl} onClick={() => void saveServer()}>{tr('Save address', '保存地址')}</button>
        </div>
      </details>
    </div>
  )
}

function Account() {
  const tr = useT()
  const s = useCloud()
  const c = getCloudController()!
  const items = useLibrary((l) => l.items)
  const user = s.user!
  const syncing = s.phase === 'syncing'
  const titleOf = (id: string) => items.find((m) => m.id === id)?.title || tr('Untitled map', '未命名导图')
  const failed = s.lastResult?.failed ?? []

  const signOut = async () => {
    const ok = await askConfirm({ title: tr('Sign out of cloud sync?', '退出云同步账号？'), body: tr('Your maps stay on this device and on the server. This device stops syncing until you sign in again.', '导图将保留在当前设备和服务器上。此设备将暂停同步，直到你重新登录。'), confirmLabel: tr('Sign out', '退出登录') })
    if (ok) await c.signOut()
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className="label">{tr('Account', '账号')}</div>
        <div className="flex items-center gap-3 rounded-xl border border-line p-3.5">
          <Cloud size={18} className="shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-semibold" title={user.email}>{user.email}</div>
            <div className="text-[12.5px] text-muted">{tr(`${user.plan.charAt(0).toUpperCase() + user.plan.slice(1)} plan`, user.plan === 'free' ? '免费方案' : `${user.plan} 方案`)}</div>
          </div>
        </div>
        <div className="space-y-3">
          <Meter label={tr('Storage', '存储空间')} used={user.usage.bytes} limit={user.usage.storageBytes} unlimited={user.usage.unlimited} fmt={formatBytes} />
          <Meter label={tr('Maps', '导图')} used={user.usage.maps} limit={user.usage.maxMaps} unlimited={user.usage.unlimited} fmt={(n) => String(n)} />
        </div>
        {user.billing?.enabled && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3">
            <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-muted">
              {user.plan === 'free' ? tr('The paid plan has much more room for maps and images.', '付费方案提供更多空间，可存储更多导图和图片。') : tr('You are on the paid plan. Change or cancel it, or see your invoices, on the payment page.', '你正在使用付费方案。前往付款页面可更改或取消方案，也可查看发票。')}
            </p>
            {user.plan === 'free' ? (
              <button className="btn primary" disabled={s.busy} onClick={() => void c.upgrade()}><Sparkles size={15} /> {tr('Upgrade', '升级')}</button>
            ) : (
              <button className="btn bordered" disabled={s.busy} onClick={() => void c.managePlan()}><CreditCard size={15} /> {tr('Manage plan', '管理方案')}</button>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn bordered" disabled={syncing} onClick={() => void c.sync('manual')}>
            <RefreshCw size={15} className={syncing ? 'animate-spin' : ''} /> {tr('Sync now', '立即同步')}
          </button>
          <button className="btn" disabled={s.busy || syncing} onClick={() => void signOut()}><LogOut size={15} /> {tr('Sign out', '退出登录')}</button>
        </div>
      </section>

      {failed.length > 0 && (
        <section className="space-y-2" aria-labelledby="cloud-failed-title">
          <div className="label" id="cloud-failed-title">{tr('Could not sync', '无法同步')}</div>
          <ul className="space-y-1.5">
            {failed.map((f) => (
              <li key={f.id} className="rounded-lg border border-[var(--danger)] px-3 py-2 text-[12.5px]">
                <span className="font-medium">{titleOf(f.id)}</span>
                <span className="text-muted"> — {f.error}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Passkeys />

      <section className="space-y-3">
        <div className="label">{tr('Automatic sync', '自动同步')}</div>
        <label className="flex items-center justify-between gap-4 text-[13px]">
          <span>{tr('Sync on a timer', '定时同步')}</span>
          <select className="field" style={{ width: 'auto', padding: '4px 8px' }} value={s.settings.intervalMin} onChange={(e) => void c.saveSettings({ intervalMin: Number(e.target.value) })}>
            <option value={0}>{tr('Never', '从不')}</option>
            <option value={1}>{tr('Every minute', '每分钟')}</option>
            <option value={5}>{tr('Every 5 minutes', '每 5 分钟')}</option>
            <option value={15}>{tr('Every 15 minutes', '每 15 分钟')}</option>
            <option value={30}>{tr('Every 30 minutes', '每 30 分钟')}</option>
          </select>
        </label>
        <Check_ label={tr('Sync about 30 seconds after I stop editing', '停止编辑约 30 秒后同步')} checked={s.settings.onChange} onChange={(v) => void c.saveSettings({ onChange: v })} />
        <Check_ label={tr('Sync when I close Mindroot', '关闭 Mindroot 时同步')} checked={s.settings.onQuit} onChange={(v) => void c.saveSettings({ onQuit: v })} />
        <p className={hint}>{tr('Two devices can edit the same map, also without a network. Mindroot merges their changes idea by idea. If both change the same text, the newer edit wins and you see a message. If one device deletes a map that another one edited, the map stays.', '两台设备可以离线编辑同一张导图。Mindroot 会逐个节点合并更改。如果两台设备修改了同一段文字，会保留较新的内容并提醒你。如果一台设备删除了另一台设备编辑过的导图，导图仍会保留。')}</p>
      </section>
    </div>
  )
}

function Passkeys() {
  const tr = useT()
  const s = useCloud()
  const c = getCloudController()!
  const [name, setName] = useState('')
  useEffect(() => void c.refreshPasskeys(), [c])
  return (
    <section className="space-y-3" aria-labelledby="cloud-passkeys-title">
      <div className="label" id="cloud-passkeys-title">{tr('Passkeys', '通行密钥')}</div>
      {s.passkeys.length > 0 ? (
        <ul className="space-y-1.5">
          {s.passkeys.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2 text-[13px]">
              <KeyRound size={15} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate" title={p.name}>{p.name}</span>
              <span className="shrink-0 text-[12px] text-muted">{ago(Date.parse(p.createdAt))}</span>
              <button className="btn icon shrink-0" style={{ width: 28, height: 28 }} aria-label={tr(`Remove passkey ${p.name}`, `移除通行密钥 ${p.name}`)} disabled={s.busy} onClick={() => void c.removePasskey(p.id, p.name)}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={hint}>{tr('No passkeys yet. A passkey signs you in with the fingerprint, face or screen lock of a device, with no email to wait for.', '尚未添加通行密钥。添加后可通过设备的指纹、面容或锁屏密码直接登录，无需等待邮件。')}</p>
      )}
      {c.passkeysAvailable ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void c.addPasskey(name).then(() => setName('')) }}>
          <label className={`${field} min-w-[10rem] flex-1`}>
            <span className="text-[13px] font-medium">{tr('Name for this passkey', '通行密钥名称')}</span>
            <input className="field" value={name} maxLength={80} placeholder={tr('This device', '此设备')} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn bordered" type="submit" disabled={s.busy}>
            {s.busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />} {tr('Add a passkey', '添加通行密钥')}
          </button>
        </form>
      ) : (
        <p className={hint}>{tr('You can add a passkey in the web version of Mindroot. In this app, sign in with the email link.', '可在 Mindroot 网页版添加通行密钥。在当前应用中，请使用邮件链接登录。')}</p>
      )}
    </section>
  )
}

function Meter({ label, used, limit, unlimited, fmt }: { label: string; used: number; limit: number; unlimited?: boolean; fmt: (n: number) => string }) {
  const tr = useT()
  const pct = percent(used, limit, unlimited)
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
        <span className="font-medium">{label}</span>
        <span className="text-muted">
          {pct >= 90 && <span className="mr-2 font-medium text-danger">{tr('Almost full', '即将用完')}</span>}
          {fmt(used)} {tr('of', '/')} {tr(formatLimit(limit, fmt, unlimited), unlimited ? '不限' : fmt(limit))}
        </span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full transition-[width]" style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--danger)' : 'var(--accent)' }} />
      </div>
    </div>
  )
}

function Check_({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
      <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}
