import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { prepareForSave, store } from '../../../io/storage'
import { refreshLibrary } from '../../../state/library'
import { goTo } from '../../../state/ui'
import type { Plugin, PluginContext } from '../../types'
import { isEmptyY, yToDoc } from './bind'
import { CollabSettings } from './CollabSettings'
import { roomName, roomToken } from './crypto'
import { decodeInvite, encodeInvite, validServerUrl, type Invite } from './invite'
import { Session, useCollab } from './session'
import { t, useT } from '../../../i18n'

/** Where and how one map is shared. The token is kept with the secrets of the app, under `token:<mapId>`. */
export interface Connection {
  serverUrl: string
  room: string
}

export interface CollabSettingsData {
  /** Server used when YOU share a map. */
  serverUrl: string
  name: string
  /** One entry per shared map (maps you shared and maps you joined). They reconnect when opened. */
  connections: Record<string, Connection>
}

export const COLLAB_DEFAULTS: CollabSettingsData = { serverUrl: '', name: '', connections: {} }
/** The master secret. Only needed to share your own maps; invitees never get it. */
const SECRET_KEY = 'secret'
const tokenKey = (mapId: string) => `token:${mapId}`

let session: Session | null = null

async function connect(ctx: PluginContext, mapId: string) {
  session?.dispose()
  session = null
  const cfg = await ctx.settings.get(COLLAB_DEFAULTS)
  const conn = cfg.connections[mapId]
  const token = (await ctx.secrets!.get(tokenKey(mapId))) ?? ''
  if (!conn || !token || !validServerUrl(conn.serverUrl)) return
  if (ctx.docs.openId() !== mapId) return // the map changed while we read the settings
  session = Session.open({ ctx, serverUrl: conn.serverUrl, room: conn.room, token, name: cfg.name, mapId })
}

function stop() {
  session?.dispose()
  session = null
}

async function share(ctx: PluginContext) {
  const doc = ctx.docs.current()
  const mapId = ctx.docs.openId()
  if (!doc || !mapId) return ctx.ui.toast(t('Open a map first', '请先打开一张导图'), 'info')
  const cfg = await ctx.settings.get(COLLAB_DEFAULTS)
  const secret = (await ctx.secrets!.get(SECRET_KEY)) ?? ''
  const existing = cfg.connections[mapId]
  if (existing && (await ctx.secrets!.get(tokenKey(mapId)))) {
    // already shared (or joined): just make sure it is connected and hand out the invite
    await connect(ctx, mapId)
    return copyInvite(ctx)
  }
  if (!cfg.serverUrl || !secret) {
    ctx.ui.toast(t('Set the server address and the secret first (Settings → Live collaboration)', '请先在“设置 → 实时协作”中设置服务器地址和密钥'), 'error')
    return ctx.ui.openSettings()
  }
  if (!validServerUrl(cfg.serverUrl)) {
    ctx.ui.toast(t('The server address must start with wss:// (ws:// only for this computer)', '服务器地址必须以 wss:// 开头，仅本机可使用 ws://'), 'error')
    return ctx.ui.openSettings()
  }
  // a fresh random part in every share: stopping and sharing again makes a NEW room, so old invites lead nowhere
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  const room = await roomName(secret, `${mapId}:${nonce}`)
  await ctx.secrets!.set(tokenKey(mapId), await roomToken(secret, room))
  await ctx.settings.set({ ...cfg, connections: { ...cfg.connections, [mapId]: { serverUrl: cfg.serverUrl, room } } })
  await connect(ctx, mapId)
  await copyInvite(ctx)
}

async function copyInvite(ctx: PluginContext) {
  const doc = ctx.docs.current()
  if (!doc) return
  const cfg = await ctx.settings.get(COLLAB_DEFAULTS)
  const conn = cfg.connections[doc.meta.id]
  const token = (await ctx.secrets!.get(tokenKey(doc.meta.id))) ?? ''
  if (!conn || !token) return ctx.ui.toast(t('This map is not shared yet. Use “Share this map live…” first.', '此导图尚未共享。请先选择“实时共享此导图…”。'), 'info')
  const text = encodeInvite({ serverUrl: conn.serverUrl, room: conn.room, token, mapId: doc.meta.id, title: doc.meta.title })
  try {
    await navigator.clipboard.writeText(text)
    ctx.ui.toast(t('Invite copied. It opens this one map only. Send it privately: anyone who has it can read and edit the map.', '已复制邀请。邀请仅适用于此导图。请私下发送，任何获得邀请的人都能查看和编辑导图。'), 'success')
  } catch {
    ctx.ui.toast(t('Could not copy the invite to the clipboard.', '无法将邀请复制到剪贴板。'), 'error')
  }
}

async function unshare(ctx: PluginContext) {
  const mapId = ctx.docs.openId()
  if (!mapId) return
  const cfg = await ctx.settings.get(COLLAB_DEFAULTS)
  const { [mapId]: _gone, ...rest } = cfg.connections
  await ctx.settings.set({ ...cfg, connections: rest })
  await ctx.secrets!.remove(tokenKey(mapId))
  stop()
  ctx.ui.toast(t('Stopped sharing this map. Everyone keeps their own copy.', '已停止共享此导图。每个人都会保留自己的副本。'), 'info')
}

/** Try the credentials of an invite: connect, wait for the first sync, and report. Never stores anything. */
async function fetchSharedMap(invite: Invite): Promise<{ ok: true; ydoc: Y.Doc; close(): void } | { ok: false; message: string }> {
  const ydoc = new Y.Doc()
  const provider = new WebsocketProvider(invite.serverUrl, invite.room, ydoc, { params: { token: invite.token }, disableBc: true })
  const close = () => {
    provider.destroy()
    ydoc.destroy()
  }
  const got = await new Promise<'ok' | 'denied' | 'timeout'>((resolve) => {
    const timer = setTimeout(() => resolve('timeout'), 15_000)
    provider.on('sync', (s: boolean) => s && (clearTimeout(timer), resolve('ok')))
    provider.on('connection-close', (e: CloseEvent | null) => e?.code === 4401 && (clearTimeout(timer), resolve('denied')))
  })
  if (got === 'denied') return close(), { ok: false, message: t('The server did not accept this invite.', '服务器拒绝了此邀请。') }
  if (got === 'timeout') return close(), { ok: false, message: t('Could not reach the server. Check the invite and your connection.', '无法连接服务器，请检查邀请和网络连接。') }
  return { ok: true, ydoc, close }
}

/**
 * Join a map from an invite.
 *  - A map you do not have yet is downloaded first; the invite is remembered only after that worked.
 *  - A map you already have is merged with the shared one, after you confirm.
 *  - If that map is already shared through another server or room, replacing it needs your confirmation too.
 * Joining never changes the connections of other maps and never touches your own secret.
 */
export async function joinFromInvite(ctx: PluginContext, text: string): Promise<{ ok: boolean; message: string }> {
  const invite = decodeInvite(text)
  if (!invite) return { ok: false, message: t('That is not a valid invite.', '邀请无效。') }
  const cfg = await ctx.settings.get(COLLAB_DEFAULTS)
  const existing = cfg.connections[invite.mapId]
  const local = await store.load(invite.mapId)
  const host = new URL(invite.serverUrl).host

  if (existing && (existing.serverUrl !== invite.serverUrl || existing.room !== invite.room)) {
    const yes = await ctx.ui.confirm({
      title: t('Replace how this map is shared?', '更换此导图的共享方式？'),
      body: t(`This map is already shared through ${new URL(existing.serverUrl).host}. The invite is for ${host}. Only continue if you trust whoever sent it.`, `此导图已通过 ${new URL(existing.serverUrl).host} 共享，邀请来自 ${host}。请仅在信任邀请人时继续。`),
      confirmLabel: t('Replace', '替换'),
      danger: true,
    })
    if (!yes) return { ok: false, message: t('Cancelled. Nothing was changed.', '已取消，未做任何更改。') }
  } else if (local && !existing) {
    const yes = await ctx.ui.confirm({
      title: t('Merge with the shared map?', '与共享导图合并？'),
      body: t(`You already have a map with this id. Joining merges it with the shared map on ${host}, and what you changed here becomes visible to the others. Only continue if you trust whoever sent the invite.`, `你已有一张相同 ID 的导图。加入后，它将与 ${host} 上的共享导图合并，其他人将看到你的本地更改。请仅在信任邀请人时继续。`),
      confirmLabel: t('Join and merge', '加入并合并'),
    })
    if (!yes) return { ok: false, message: t('Cancelled. Nothing was changed.', '已取消，未做任何更改。') }
  }

  if (!local) {
    const r = await fetchSharedMap(invite)
    if (!r.ok) return r
    try {
      if (isEmptyY(r.ydoc)) return { ok: false, message: t('That shared map is empty or no longer shared.', '该导图为空或已停止共享。') }
      const now = Date.now()
      const doc = yToDoc(r.ydoc, { id: invite.mapId, title: invite.title || 'Shared map', createdAt: now, updatedAt: now, nodeCount: 0, tags: [] })
      prepareForSave(doc)
      await store.save(doc)
      await refreshLibrary()
    } finally {
      r.close()
    }
  }
  // it worked (or you confirmed): remember this map's credentials, and only this map's
  await ctx.secrets!.set(tokenKey(invite.mapId), invite.token)
  await ctx.settings.set({ ...cfg, connections: { ...cfg.connections, [invite.mapId]: { serverUrl: invite.serverUrl, room: invite.room } } })
  goTo({ name: 'editor', id: invite.mapId })
  return { ok: true, message: t('Joined. The map is open.', '已加入并打开共享导图。') }
}

export const collabPlugin: Plugin = {
  manifest: {
    id: 'mindroot.collab',
    name: 'Live collaboration',
    version: '1.0.0',
    description: 'Edit a map together with other people at the same time, through a small relay server you run. Offline edits merge when you reconnect.',
    permissions: ['secrets'],
  },
  activate(ctx) {
    const cmd = (id: string, en: string, zh: string, run: () => void | Promise<void>) => ctx.commands.register({ id, get title() { return t(en, zh) }, get group() { return t('Collaboration', '协作') }, run })
    cmd('share', 'Share this map live…', '实时共享此导图…', () => share(ctx))
    cmd('invite', 'Copy the invite for this shared map', '复制此导图的共享邀请', () => copyInvite(ctx))
    cmd('stop', 'Stop sharing this map', '停止共享此导图', () => unshare(ctx))
    cmd('join', 'Join a shared map…', '加入共享导图…', () => ctx.ui.openSettings())
    ctx.settingsPanel.register({ title: 'Live collaboration', render: () => <CollabSettings ctx={ctx} /> })
    ctx.status.register({ id: 'live', order: 20, render: () => <LiveChip /> })
    ctx.events.on('doc:opened', (p) => void connect(ctx, (p as { id: string }).id).catch((e) => console.error('live session failed', e)))
    ctx.events.on('doc:closed', stop)
    ctx.events.on('app:before-quit', stop)
    // the plugin was switched on while a map is open
    const open = ctx.docs.openId()
    if (open) void connect(ctx, open).catch(() => {})
  },
  deactivate() {
    stop()
  },
}

function LiveChip() {
  const tr = useT()
  const { status, others, message } = useCollab()
  if (status === 'off') return null
  const text = {
    connecting: tr('Connecting…', '正在连接…'),
    live: others > 0 ? tr(`Live · ${others} ${others === 1 ? 'other' : 'others'} here`, `实时协作 · 另有 ${others} 人在线`) : tr('Live · just you', '实时协作 · 仅你在线'),
    offline: tr('Offline · edits kept', '已离线 · 已保留更改'),
    denied: tr('Not allowed', '无权限'),
    error: tr('Sharing problem', '共享异常'),
  }[status]
  const color = status === 'live' ? '#16a34a' : status === 'connecting' ? '#d97706' : '#dc2626'
  return (
    <span className="no-drag flex items-center gap-1.5 text-[12px] text-muted" role="status" aria-live="polite" title={message || undefined} data-collab-status={status}>
      <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: color }} />
      {text}
    </span>
  )
}
