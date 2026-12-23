import { create } from 'zustand'
import { t } from '../../../i18n'
import type { PluginContext } from '../../types'

export const HUB_URL = 'http://127.0.0.1:37659'
const GRANT = 'mr.desktopDevice.v1'
export type WebPhase = 'off' | 'pairing' | 'online' | 'offline' | 'syncing' | 'conflict' | 'error' | 'revoked'
export function webStatus(status: WebPhase) {
  switch (status) {
    case 'off': return t('Not paired', '未配对')
    case 'pairing': return t('Pairing…', '正在配对…')
    case 'online': return t('Synced', '已同步')
    case 'offline': return t('Offline · using local copy', '离线 · 使用本地副本')
    case 'syncing': return t('Syncing…', '同步中…')
    case 'conflict': return t('Conflict saved', '已保留冲突版本')
    case 'error': return t('Sync needs attention', '同步遇到问题')
    case 'revoked': return t('Access revoked', '授权已失效')
  }
}

export class WebLink {
  readonly useState = create<{ phase: WebPhase; info: string; code: string; paired: boolean }>(
    () => ({ phase: 'off', info: '', code: '', paired: false }))
  private stop?: () => void
  private abort?: AbortController
  private disposed = false
  constructor(readonly ctx: PluginContext) {}

  init() {
    const token = localStorage.getItem(GRANT)
    if (token) void this.start(token)
    window.addEventListener('hashchange', this.takeCode)
    window.addEventListener('storage', this.storage)
    this.takeCode()
  }

  private storage = (e: StorageEvent) => {
    if (e.key !== GRANT) return
    if (e.newValue) void this.start(e.newValue)
    else this.stopSync()
  }

  private takeCode = () => {
    const matched = /^#\/pair\/(\d{8})$/.exec(location.hash)
    if (!matched) return
    history.replaceState(null, '', location.pathname + location.search + '#/')
    if (!this.useState.getState().paired) this.useState.setState({ code: matched[1] })
    this.ctx.ui.openSettings()
  }

  async pair(code: string, name: string) {
    if (this.disposed || this.useState.getState().phase === 'pairing') return
    this.useState.setState({ phase: 'pairing', info: '' })
    const abort = this.abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 8000)
    try {
      const response = await fetch(HUB_URL + '/pair', { method: 'POST', redirect: 'error', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name }), signal: abort.signal })
      if (!response.ok) throw new Error('pair')
      const { token } = await response.json()
      if (this.disposed || !token || typeof token !== 'string') throw new Error('pair')
      localStorage.setItem(GRANT, token)
      this.useState.setState({ code: '' })
      await this.start(token)
    } catch (e) {
      this.useState.setState({ phase: 'off', info: e instanceof Error && e.message === 'pair'
        ? t('Invalid or expired code. Generate a new code in the desktop app.', '配对码无效或已过期，请在桌面端重新生成。')
        : t('Open the desktop app and enable Web sync on this computer.', '请打开本机桌面应用并开启 Web 数据互通。') })
    } finally {
      clearTimeout(timer)
    }
  }

  private async start(token: string) {
    this.stopSync()
    const abort = this.abort = new AbortController()
    this.useState.setState({ paired: true, phase: 'syncing' })
    try {
      const { startLibrarySync } = await import('../../../sync/desktop')
      if (abort.signal.aborted) return
      this.stop = startLibrarySync(async input => {
        const timeout = new AbortController()
        const cancel = () => timeout.abort()
        if (abort.signal.aborted) throw new Error('Disconnected')
        abort.signal.addEventListener('abort', cancel, { once: true })
        const timer = setTimeout(cancel, 47000)
        try {
          const res = await fetch(HUB_URL + '/web', { method: 'POST', credentials: 'omit', redirect: 'error',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify(input), signal: timeout.signal })
          if (res.status === 401 && !abort.signal.aborted) this.disconnect(true)
          if (!res.ok) throw new Error('Desktop unavailable')
          return await res.json()
        } finally {
          clearTimeout(timer)
          abort.signal.removeEventListener('abort', cancel)
        }
      }, (phase, info = '') => { if (!abort.signal.aborted) this.useState.setState({ phase, info }) })
    } catch {
      if (!abort.signal.aborted) this.useState.setState({ phase: 'error' })
    }
  }

  private stopSync() {
    this.abort?.abort()
    this.stop?.()
    this.stop = undefined
    this.useState.setState({ phase: 'off', info: '', paired: false })
  }
  disconnect(revoked = false) {
    this.stopSync()
    localStorage.removeItem(GRANT)
    if (revoked) this.useState.setState({ phase: 'revoked' })
  }
  dispose() {
    this.disposed = true
    window.removeEventListener('hashchange', this.takeCode)
    window.removeEventListener('storage', this.storage)
    this.stopSync()
  }
}
