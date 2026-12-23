import { create } from 'zustand'
import type { PluginContext } from '../../types'
import { t } from '../../../i18n'

export interface Device { id: string; name: string; origin: string; lastSeen: number }
export interface HubStatus { mcp: boolean; web: boolean; port: number; devices: Device[] }
export type ClientId = 'codex' | 'claude' | 'cursor'
interface Request { id: string; kind: 'mcp' | 'web'; input: unknown; expires: number }
interface Preferences {
  auto: boolean
  keepAlive: boolean
  web: boolean
  read: boolean
  write: boolean
  library: boolean
}
const defaults: Preferences = { auto: true, keepAlive: false, web: false, read: false, write: false, library: false }
const stopped: HubStatus = { mcp: false, web: false, port: 37659, devices: [] }
let keepAlive = false
export const keepHubRunning = () => keepAlive

function preferences(raw: Partial<Preferences>): Preferences {
  const read = raw.read === true
  return { auto: raw.auto !== false, keepAlive: raw.keepAlive === true, web: raw.web === true,
    read, write: read && raw.write === true, library: read && raw.library === true }
}

export class DesktopHub {
  readonly useState = create<{
    status: HubStatus; prefs: Preferences; error: string; busy: boolean
  }>(() => ({ status: stopped, prefs: defaults, error: '', busy: false }))
  private unlisten?: () => void
  private disposed = false
  private agentEpoch = 0
  private webEpoch = 0
  private queue: Promise<void> = Promise.resolve()

  constructor(readonly ctx: PluginContext) {}

  async init() {
    try {
      const { native } = await this.ctx.settings.get({ native: defaults })
      const prefs = preferences(native ?? defaults)
      if (this.disposed) return
      this.useState.setState({ prefs })
      const { listen } = await import('@tauri-apps/api/event')
      const remove = await listen<Request>('hub:request', e => this.enqueue(e.payload))
      if (this.disposed) return remove()
      this.unlisten = remove
      await this.start(prefs.auto, prefs.web)
    } catch (e) {
      this.useState.setState({ error: String(e) })
    }
  }

  // All writes, from both Web and MCP, go through the same live editor, in arrival order.
  private enqueue(req: Request) {
    const web = req.kind === 'web'
    const epoch = web ? this.webEpoch : this.agentEpoch
    const active = () => !this.disposed && Date.now() < req.expires && (web
      ? this.useState.getState().status.web && epoch === this.webEpoch
      : this.useState.getState().status.mcp && epoch === this.agentEpoch)
    const answer = async () => {
      let result: unknown = null
      let error: string | null = null
      try {
        if (!active()) throw new Error('Request expired or access revoked.')
        if (web) {
          const { handleLibraryRequest } = await import('../../../sync/desktop')
          if (!active()) throw new Error('Web access ended.')
          result = await handleLibraryRequest(req.input, active)
        } else {
          const { desktopRpc } = await import('../../../agent/desktopRpc')
          const { read, write, library } = this.useState.getState().prefs
          if (!active()) throw new Error('MCP access ended.')
          result = await desktopRpc(this.ctx, { read, write, library, active }, req.input)
        }
        if (!active()) throw new Error('Request expired or access revoked. Check the map before retrying.')
      } catch (e) {
        result = null
        error = e instanceof Error ? e.message.slice(0, 600) : 'The app could not process the request.'
      }
      await this.ctx.native!.invoke('hub_reply', { id: req.id, result: result ?? null, error })
    }
    // The Rust side may already have removed an expired or cancelled reply.
    this.queue = this.queue.then(answer).catch(() => {})
  }

  private async start(mcp: boolean, web: boolean) {
    if (this.disposed) return
    const prev = this.useState.getState().status
    if (prev.mcp !== mcp) this.agentEpoch++
    if (prev.web !== web) this.webEpoch++
    const status = await this.ctx.native!.invoke<HubStatus>('hub_start', { mcp, web })
    if (!this.disposed) {
      this.useState.setState({ status })
      keepAlive = this.useState.getState().prefs.keepAlive && (status.mcp || status.web)
    }
  }

  async refresh() {
    if (this.disposed || this.useState.getState().busy) return
    const status = await this.ctx.native!.invoke<HubStatus>('hub_status')
    if (!this.disposed && !this.useState.getState().busy) this.useState.setState({ status })
  }

  async change(patch: Partial<Preferences>, running = this.useState.getState().status.mcp) {
    const { prefs, status, busy } = this.useState.getState()
    if (busy || this.disposed) return false
    const next = preferences({ ...prefs, ...patch })
    const changedAccess = next.read !== prefs.read || next.write !== prefs.write || next.library !== prefs.library
    if (changedAccess) this.agentEpoch++
    this.useState.setState({ busy: true, error: '' })
    // Revocation is immediate. Never grant new access before the preference was saved.
    if (changedAccess) this.useState.setState({ prefs: { ...prefs, read: prefs.read && next.read,
      write: prefs.write && next.write, library: prefs.library && next.library } })
    try {
      if (status.web && !next.web) await this.start(status.mcp, false)
      const existing = await this.ctx.settings.get({})
      await this.ctx.settings.set({ ...existing, native: next })
      this.useState.setState({ prefs: next })
      if (status.mcp !== running || this.useState.getState().status.web !== next.web) await this.start(running, next.web)
      keepAlive = next.keepAlive && (running || next.web)
      return true
    } catch (e) {
      await this.refreshAfterFailure()
      this.useState.setState({ error: String(e) })
      return false
    } finally {
      this.useState.setState({ busy: false })
    }
  }

  private async refreshAfterFailure() {
    try {
      const status = await this.ctx.native!.invoke<HubStatus>('hub_status')
      this.useState.setState({ status })
    } catch {
      this.useState.setState({ status: stopped })
    }
  }

  async configure(client: ClientId | 'other', label: string) {
    const { prefs } = this.useState.getState()
    const custom = client === 'other'
    // Resolve the executable before the user gesture. WebKit requires clipboard
    // writes to happen directly after the confirmation, without a round-trip.
    const config = custom ? await this.ctx.native!.invoke<string>('client_config') : ''
    const granted = await this.ctx.ui.confirm({
      title: custom ? t('Copy MCP configuration?', '复制 MCP 配置？') : t('Connect ' + label + '?', '连接 ' + label + '？'),
      body: (custom ? '' : t('This updates the user configuration for ' + label + '. ', '将更新 ' + label + ' 的用户配置。')) +
        t('Start the local service and allow this computer’s MCP clients to read the current map and notes. All clients share the permissions below. They may send content to a model provider.',
          '启动本机服务，并允许本机 MCP 客户端读取当前导图和备注。所有客户端共用下方权限，可能把内容发送给模型服务商。') +
        (prefs.write || prefs.library ? t(' Additional permissions are already enabled.', '当前还有额外权限已开启。') : ''),
      confirmLabel: custom ? t('Allow and copy', '允许并复制') : t('Allow and configure', '允许并配置'),
    })
    if (!granted || this.disposed) return false
    if (custom) {
      await navigator.clipboard.writeText(config)
    } else await this.ctx.native!.invoke<string>('configure_client', { client })
    return this.change({ read: true }, true)
  }

  async revoke(id: string) {
    this.webEpoch++
    await this.ctx.native!.invoke('hub_revoke', { id })
    await this.refresh()
  }

  async dispose() {
    if (this.disposed) return
    this.disposed = true
    this.unlisten?.()
    keepAlive = false
    await this.ctx.native!.invoke('hub_start', { mcp: false, web: false }).catch(() => {})
  }
}
