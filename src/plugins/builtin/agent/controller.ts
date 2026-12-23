import { t } from '../../../i18n'
import { create } from 'zustand'
import { AGENT_PORT, validToken } from '../../../agent/wire'
import type { PluginContext } from '../../types'
import type { AgentStatus } from './connection'

export interface AgentOptions {
  port: number
  write: boolean
  library: boolean
}

const defaults = { port: AGENT_PORT, write: false, library: false, enabled: false, paired: false }
export const validPort = (port: number) => Number.isInteger(port) && port >= 1024 && port <= 65535

interface State extends AgentOptions {
  status: AgentStatus | 'off'
  paired: boolean
  busy: boolean
  error: 'storage' | 'missing' | 'port' | 'connection' | null
}

export function statusText(status: AgentStatus | 'off') {
  switch (status) {
    case 'off': return t('Off', '已关闭')
    case 'connecting': return t('Connecting', '连接中')
    case 'connected': return t('Connected', '已连接')
    case 'disconnected': return t('Disconnected', '已断开')
    case 'rejected': return t('Pairing rejected', '配对被拒绝')
  }
}

export class AgentController {
  readonly useState = create<State>(() => ({ port: AGENT_PORT, write: false, library: false, paired: false, busy: false, status: 'off', error: null }))
  private epoch = 0
  private stop?: () => void
  private disposed = false

  constructor(readonly ctx: PluginContext) {}

  async init() {
    const cfg = await this.ctx.settings.get(defaults)
    if (this.disposed) return
    const paired = cfg.paired === true || cfg.enabled === true
    if (!validPort(cfg.port)) return this.useState.setState({ paired, error: 'port' })
    this.useState.setState({ port: cfg.port, paired })
    // Disabled installations neither prompt for Keychain access nor load the socket code.
    if (cfg.enabled === true) {
      await this.connect({ port: cfg.port, write: cfg.write === true, library: cfg.library === true }, '', true)
    }
  }

  private revoke() {
    this.epoch++
    this.stop?.()
    this.stop = undefined
  }

  dispose() {
    this.disposed = true
    this.revoke()
  }

  async connect({ port, write, library }: AgentOptions, key = '', restoring = false) {
    if (this.disposed || this.useState.getState().busy) return
    this.revoke()
    const epoch = this.epoch
    const current = () => epoch === this.epoch
    const set = (patch: Partial<State>) => { if (current()) this.useState.setState(patch) }
    set({ busy: true, error: null, status: 'off' })
    try {
      if (!validPort(port)) return set({ error: 'port' })
      const token = key || await this.ctx.secrets!.get('token')
      if (!current()) return
      if (!validToken(token)) return set({ error: 'missing', paired: false })
      if (!restoring) {
        if (key) {
          // Never grant a replacement key the previous key's permissions if saving fails.
          await this.ctx.settings.set({ ...defaults, port, paired: true })
          if (!current()) return
          await this.ctx.secrets!.set('token', token)
          set({ paired: true })
          if (!current()) return
        }
        await this.ctx.settings.set({ enabled: true, paired: true, port, write, library })
      }
      if (!current()) return
      set({ port, write, library, paired: true, status: 'connecting' })
      const { connectAgent } = await import('./connection')
      if (!current()) return
      let session = 0
      this.stop = connectAgent({
        port,
        token,
        onStatus: status => {
          // Invalidate in-flight work even if the same socket manager reconnects.
          session++
          set({ status })
        },
        dispatch: async (name, args, expires) => {
          const requestSession = session
          const active = () => current() && session === requestSession && Date.now() < expires
            && this.useState.getState().status === 'connected'
          if (!active()) throw new Error('Agent session ended or request expired.')
          const { dispatchAgent } = await import('../../../agent/dispatch')
          if (!active()) throw new Error('Agent session ended or request expired.')
          const result = await dispatchAgent(this.ctx, { write, library, active }, name, args)
          if (!active()) throw new Error('Agent session ended or request expired.')
          return result
        },
      })
    } catch {
      // Do not expose errors from the secret store, which may contain sensitive details.
      const loading = this.useState.getState().status === 'connecting'
      set({ error: loading ? 'connection' : 'storage', status: 'off' })
    } finally {
      set({ busy: false })
    }
  }

  async disconnect(forget = false) {
    if (this.disposed) return
    this.revoke()
    this.useState.setState({ status: 'off', write: false, library: false, busy: true, error: null })
    // Disable automatic reconnection even if removing the key fails, and vice versa.
    if (forget) {
      try {
        await this.ctx.secrets!.remove('token')
        this.useState.setState({ paired: false, port: defaults.port })
      } catch {
        this.useState.setState({ error: 'storage' })
      }
    }
    try {
      const { port, paired } = this.useState.getState()
      await this.ctx.settings.set({ ...defaults, port, paired })
    } catch {
      this.useState.setState({ error: 'storage' })
    } finally {
      this.useState.setState({ busy: false })
    }
  }
}
