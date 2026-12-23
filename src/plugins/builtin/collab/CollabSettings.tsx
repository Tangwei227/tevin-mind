import { useEffect, useState } from 'react'
import type { PluginContext } from '../../types'
import { COLLAB_DEFAULTS, joinFromInvite, type CollabSettingsData } from './index'
import { validServerUrl } from './invite'
import { useT } from '../../../i18n'
import { useShortcutHint } from '../../../state/shortcuts'

const randomSecret = () => {
  const b = new Uint8Array(32)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export function CollabSettings({ ctx }: { ctx: PluginContext }) {
  const tr = useT()
  const palette = useShortcutHint()('palette')
  const [cfg, setCfg] = useState<CollabSettingsData>(COLLAB_DEFAULTS)
  const [hasSecret, setHasSecret] = useState(false)
  const [secretInput, setSecretInput] = useState('')
  const [invite, setInvite] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void ctx.settings.get(COLLAB_DEFAULTS).then(setCfg)
    void ctx.secrets!.get('secret').then((s) => setHasSecret(!!s))
  }, [ctx])

  const save = (next: CollabSettingsData) => {
    setCfg(next)
    void ctx.settings.set(next)
  }
  const saveSecret = async (value: string) => {
    const v = value.trim()
    if (v.length < 16) return setMsg({ ok: false, text: tr('The secret must be at least 16 characters.', '密钥至少需要 16 个字符。') })
    await ctx.secrets!.set('secret', v)
    setHasSecret(true)
    setSecretInput('')
    setMsg({ ok: true, text: tr('Secret saved.', '已保存密钥。') })
  }
  const urlBad = cfg.serverUrl !== '' && !validServerUrl(cfg.serverUrl)

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted">
        {tr('Work on a map together at the same time. You run a small relay server (see ', '与他人实时编辑同一张导图。请先搭建中继服务器（参见 ')}<code>server/relay</code>{tr(') and everyone uses the same secret. Edits made offline are merged when you reconnect. Undo only undoes your own changes.', '）。重新连接后，离线编辑会自动合并。撤销操作只影响你自己的更改。')}
      </p>
      <label className="block text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('Relay server address', '中继服务器地址')}</span>
        <input className="field" aria-label={tr('Relay server address', '中继服务器地址')} placeholder="wss://relay.example.com" spellCheck={false} value={cfg.serverUrl} onChange={(e) => save({ ...cfg, serverUrl: e.target.value.trim() })} />
        {urlBad && <span className="mt-1 block text-[12px]" style={{ color: 'var(--danger)' }}>{tr('It must start with wss:// (ws:// is only allowed for localhost).', '地址必须以 wss:// 开头，仅 localhost 可使用 ws://。')}</span>}
      </label>
      <label className="block text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('Your name (shown to others)', '你的名字（其他人可见）')}</span>
        <input className="field" aria-label={tr('Your name', '你的名字')} dir="auto" value={cfg.name} onChange={(e) => save({ ...cfg, name: e.target.value })} />
      </label>
      <div className="text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('Relay secret (only needed to share your own maps)', '中继密钥（仅在分享自己的导图时需要）')} {hasSecret && <b className="text-ink">{tr('· saved', '· 已保存')}</b>}</span>
        <div className="flex gap-2">
          <input className="field" type="password" aria-label={tr('Shared secret', '共享密钥')} autoComplete="off" placeholder={hasSecret ? tr('•••••••• (saved, type a new one to replace)', '••••••••（已保存，输入新密钥可替换）') : tr('At least 16 characters', '至少 16 个字符')} value={secretInput} onChange={(e) => setSecretInput(e.target.value)} />
          <button className="btn bordered" disabled={!secretInput.trim()} onClick={() => void saveSecret(secretInput)}>{tr('Save', '保存')}</button>
          <button className="btn" title={tr('Make a long random secret', '生成随机长密钥')} onClick={() => void saveSecret(randomSecret())}>{tr('Generate', '生成')}</button>
        </div>
      </div>

      <div className="rounded-xl border border-line p-3.5">
        <div className="mb-1.5 text-[13px] font-semibold">{tr('Join a shared map', '加入共享导图')}</div>
        <p className="mb-2 text-[12.5px] text-muted">{tr('Paste the invite someone sent you. It sets the server and secret and opens the map.', '粘贴收到的邀请，即可连接对应的服务器并打开导图。')}</p>
        <textarea className="field" rows={2} aria-label={tr('Invite', '邀请')} placeholder="mindroot-invite:…" spellCheck={false} style={{ resize: 'vertical' }} value={invite} onChange={(e) => setInvite(e.target.value)} />
        <button className="btn primary mt-2" disabled={busy || !invite.trim()} onClick={async () => {
          setBusy(true)
          setMsg(null)
          try {
            const r = await joinFromInvite(ctx, invite)
            setMsg({ ok: r.ok, text: r.message })
            if (r.ok) setInvite('')
          } finally {
            setBusy(false)
          }
        }}>{busy ? tr('Joining…', '正在加入…') : tr('Join', '加入')}</button>
      </div>
      {msg && <p className="text-[12.5px]" role="status" style={{ color: msg.ok ? undefined : 'var(--danger)' }}>{msg.text}</p>}
      <p className="text-[12px] text-muted">{tr(`Shared maps on this computer: ${Object.keys(cfg.connections).length}. An invite opens one map only and never contains your secret. Use “Stop sharing this map” in the command palette (${palette}) to stop.`, `本机有 ${Object.keys(cfg.connections).length} 张共享导图。每份邀请只能打开一张导图，不包含中继密钥。如需停止共享，请在命令面板（${palette}）中选择“停止共享此导图”。`)}</p>
    </div>
  )
}
