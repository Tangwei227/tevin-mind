import { useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { AGENT_PORT, validToken } from '../../../agent/wire'
import { useT } from '../../../i18n'
import { type AgentController, statusText, validPort } from './controller'

export default function AgentSettings({ controller }: { controller: AgentController }) {
  const tr = useT()
  const state = controller.useState()
  const { paired, status, busy, error } = state
  const enabled = status !== 'off'
  const [key, setKey] = useState('')
  const [port, setPort] = useState(String(state.port))
  const [scope, setScope] = useState({ write: state.write, library: state.library })
  const [invalid, setInvalid] = useState<'port' | 'key' | null>(null)
  const token = key.trim().toLowerCase()

  const connect = async () => {
    if (!/^\d+$/.test(port) || !validPort(Number(port))) return setInvalid('port')
    if ((!paired || token) && !validToken(token)) return setInvalid('key')
    setInvalid(null)
    setKey('')
    await controller.connect({ port: Number(port), ...scope }, token)
  }
  const change = (access: keyof typeof scope, allowed: boolean) => {
    const next = { ...scope, [access]: allowed }
    setScope(next)
    if (enabled) void controller.connect({ port: state.port, ...next })
  }
  const disconnect = (forget: boolean) => {
    setInvalid(null)
    setKey('')
    setPort(String(forget ? AGENT_PORT : state.port))
    setScope({ write: false, library: false })
    void controller.disconnect(forget)
  }
  const messages = {
    port: tr('Enter a port from 1024 to 65535.', '请输入 1024 到 65535 之间的端口号。'),
    key: tr('Enter the 64-character hexadecimal pairing key.', '请输入 64 位十六进制配对密钥。'),
    missing: tr('Enter the pairing key again to reconnect.', '请重新输入配对密钥后连接。'),
    storage: tr('Access has stopped. Could not read or save the pairing. Retry before restarting Mindroot.', '访问已停止。无法读取或保存配对信息，请在重启 Mindroot 前重试。'),
    connection: tr('Could not start the connection. Reload Mindroot and try again.', '无法启动连接，请重新打开 Mindroot 后重试。'),
  }
  const problem = invalid ?? error

  return (
    <div className="space-y-4 text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status" aria-label={tr('Agent connection', '智能体连接状态')} className="flex items-center gap-2 font-medium">
          <span className={`size-2 rounded-full ${status === 'connected' ? 'bg-accent' : status === 'rejected' ? 'bg-danger' : status === 'connecting' ? 'animate-pulse bg-accent' : 'bg-muted'}`} />
          {statusText(status)}
        </span>
        <code className="text-xs text-muted">127.0.0.1:{state.port}</code>
      </div>
      {status === 'rejected' && <p className="text-danger" role="alert">{tr('Check the pairing key and close any other connected Mindroot window.', '请核对配对密钥，并关闭其他已连接的 Mindroot 窗口。')}</p>}
      {status === 'disconnected' && <p className="text-muted">{tr('Waiting for the local MCP server. Start a new agent session to reconnect automatically.', '正在等待本机 MCP 服务。启动新的智能体会话后会自动重连。')}</p>}
      <details className="group rounded-xl border border-line px-3.5 py-2.5" open={!paired}>
        <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium">
          <ChevronRight size={14} className="transition-transform group-open:rotate-90" />
          {tr('Set up Codex or another MCP client', '配置 Codex 或其他 MCP 客户端')}
        </summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[12.5px] text-muted">
          <li>{tr('In the project folder, run ', '在项目目录运行 ')}<code className="whitespace-nowrap select-all text-ink">pnpm mcp:codex</code>
            {tr(' to register the server. For other clients, run ', ' 注册服务。其他客户端请运行 ')}<code className="whitespace-nowrap select-all text-ink">pnpm mcp:setup</code>{tr(' and follow its instructions.', '。')}</li>
          <li>{tr('Start a new Codex or agent session. Paste the key from the terminal below and connect.', '重新打开 Codex 或其他智能体会话。将终端显示的密钥粘贴到下方并连接。')}</li>
        </ol>
      </details>
      <form className="space-y-4" noValidate onSubmit={e => { e.preventDefault(); void connect() }}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div>
            <div className="grid grid-cols-[minmax(0,1fr)_5.75rem] gap-3">
              <label className="min-w-0">
                {tr('Pairing key', '配对密钥')}
                <input type="password" autoComplete="new-password" spellCheck={false} className="field mt-1 w-full"
                  aria-label={tr('Pairing key', '配对密钥')} aria-invalid={invalid === 'key'}
                  placeholder={paired ? tr('Saved key · leave blank to keep', '已保存，留空即可沿用') : tr('64 hex characters', '64 位十六进制密钥')}
                  value={key} onChange={e => { setKey(e.target.value); setInvalid(null) }} />
              </label>
              <label>
                {tr('Port', '端口')}
                <input type="number" inputMode="numeric" min={1024} max={65535} className="field mt-1 w-full"
                  aria-label={tr('Port', '端口')} aria-invalid={invalid === 'port'}
                  value={port} onChange={e => { setPort(e.target.value); setInvalid(null) }} />
              </label>
            </div>
            <p className="mt-1.5 text-xs text-muted">{controller.ctx.isDesktop
              ? tr('The pairing key is kept in the app’s secret store. Keep it private.', '密钥保存在应用的密钥存储中，请勿分享。')
              : tr('The pairing key lasts only for this browser tab. Keep it private.', '密钥仅保留在此浏览器标签页的会话中，请勿分享。')}</p>
          </div>
          <section className="space-y-2 border-t border-line pt-3.5">
            <h4 className="font-medium">{tr('Agent access', '智能体权限')}</h4>
            <p className="text-[12.5px] text-muted">{tr(
              'By default, the agent can read the map you have open, including notes. It may send that content to its model provider. Only pair clients you trust.',
              '默认只读当前导图和备注。智能体可能将内容发送给模型服务商，请仅配对可信客户端。')}</p>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--accent)]" checked={scope.write}
                aria-label={tr('Allow edits', '允许编辑')} onChange={e => change('write', e.target.checked)} />
              <span>{tr('Allow edits', '允许编辑')}<span className="block text-xs text-muted">{tr('Allow changes to nodes, deletion of branches and editor commands.', '允许修改节点、删除分支和执行编辑器命令。')}</span></span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--accent)]" checked={scope.library}
                aria-label={tr('Access all maps', '访问整个导图库')} onChange={e => change('library', e.target.checked)} />
              <span>{tr('Access all maps', '访问整个导图库')}<span className="block text-xs text-muted">{tr('Include closed maps and templates. With edits enabled, the agent can create maps or move them to trash.', '包括未打开的导图和模板。同时允许编辑后，智能体可以新建导图或将导图移至回收站。')}</span></span>
            </label>
            {enabled && <p className="text-xs text-muted">{tr('Permission changes take effect immediately. Disconnecting resets both permissions.', '权限更改立即生效。断开连接后，两项权限都会重置。')}</p>}
          </section>
          {problem && <p role="alert" className="text-danger">{messages[problem]}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn primary" type="submit">
              {busy && <Loader2 size={14} className="animate-spin" />}
              {paired && !token ? tr('Reconnect', '重新连接') : tr('Save and connect', '保存并连接')}
            </button>
            {enabled && <button className="btn bordered" type="button" onClick={() => disconnect(false)}>{tr('Disconnect', '断开连接')}</button>}
            {paired && <button className="btn danger sm:ml-auto" type="button" onClick={() => disconnect(true)}>{tr('Forget pairing', '忘记配对')}</button>}
          </div>
        </fieldset>
      </form>
    </div>
  )
}
