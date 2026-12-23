import { lazy, Suspense } from 'react'
import { Loader2, Monitor, Plug, Unplug } from 'lucide-react'
import { t, useT } from '../../../i18n'
import type { Plugin } from '../../types'
import { AgentController, statusText } from './controller'
import { DesktopHub } from './desktop'
import { WebLink, webStatus } from './web'

const DesktopSettings = lazy(() => import('./Connections').then(m => ({ default: m.DesktopSettings })))
const WebSettings = lazy(() => import('./Connections').then(m => ({ default: m.WebSettings })))

function DesktopStatus({ hub }: { hub: DesktopHub }) {
  const tr = useT()
  const { status, prefs, error } = hub.useState()
  if (!error && !(status.mcp && prefs.read) && !status.web) return null
  const scope = !prefs.read ? tr('No access', '未授权') : prefs.write ? tr('Can edit', '可编辑') : tr('Read only', '只读')
  return <button className="btn" onClick={() => hub.ctx.ui.openSettings()}
    aria-label={tr('Agent connection settings', '智能体连接设置')} title={error || (status.mcp && prefs.read ? 'MCP · ' + scope : tr('Web sync', 'Web 数据互通'))}>
    {error ? <Unplug size={14} className="text-danger" /> : <Plug size={14} className="text-accent" />}
    <span className="hidden md:inline">{status.mcp && prefs.read ? 'MCP' : 'Web'}</span>
  </button>
}

function WebStatus({ controller, link }: { controller: AgentController; link: WebLink }) {
  const tr = useT()
  const { status, write } = controller.useState()
  const phase = link.useState(s => s.phase)
  const showMcp = status !== 'off'
  if (!showMcp && phase === 'off') return null
  const Icon = showMcp ? (status === 'connecting' ? Loader2 : status === 'connected' ? Plug : Unplug) : Monitor
  const scope = write ? tr('Can edit', '可编辑') : tr('Read only', '只读')
  const ok = showMcp ? status === 'connected' : phase === 'online' || phase === 'syncing'
  return <button className="btn" onClick={() => controller.ctx.ui.openSettings()}
    aria-label={tr('Agent connection settings', '智能体连接设置')}
    title={showMcp ? 'MCP · ' + statusText(status) + ' · ' + scope : webStatus(phase)}>
    <Icon size={14} className={status === 'connecting' ? 'animate-spin' : ok ? 'text-accent' : 'text-muted'} />
    <span className="hidden md:inline">{showMcp ? 'MCP' : webStatus(phase)}</span>
  </button>
}

let dispose: (() => void | Promise<void>) | undefined
export const agentPlugin: Plugin = {
  manifest: {
    id: 'mindroot.agent', name: 'Agents & connections', version: '2.0.0',
    description: 'Connect MCP clients and sync your library with browsers on this computer.',
    permissions: ['secrets', 'native'],
  },
  async activate(ctx) {
    const title = 'Agents & connections'
    if (ctx.isDesktop) {
      const hub = new DesktopHub(ctx)
      dispose = () => hub.dispose()
      ctx.settingsPanel.register({ title, render: () => <Suspense fallback={<Loader2 className="animate-spin" size={16} />}><DesktopSettings hub={hub} /></Suspense> })
      ctx.status.register({ id: 'connection', order: 12, render: () => <DesktopStatus hub={hub} /> })
      await hub.init()
    } else {
      const controller = new AgentController(ctx)
      const link = new WebLink(ctx)
      dispose = () => { controller.dispose(); link.dispose() }
      ctx.settingsPanel.register({ title, render: () => <Suspense fallback={<Loader2 className="animate-spin" size={16} />}><WebSettings link={link} controller={controller} /></Suspense> })
      ctx.status.register({ id: 'connection', order: 12, render: () => <WebStatus controller={controller} link={link} /> })
      link.init()
      await controller.init()
    }
    ctx.commands.register({
      id: 'settings', group: 'MCP',
      get title() { return t('Configure Codex or another agent', '配置 Codex 或其他智能体') },
      run: () => ctx.ui.openSettings(),
    })
    ctx.events.on('app:before-quit', () => dispose?.())
  },
  async deactivate() {
    const stop = dispose
    dispose = undefined
    await stop?.()
  },
}
