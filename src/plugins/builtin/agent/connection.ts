import { handshake, responder, validToken, type Dispatch } from '../../../agent/wire'

export type AgentStatus = 'connecting' | 'connected' | 'disconnected' | 'rejected'

interface Connection {
  token: string
  port: number
  dispatch: Dispatch
  onStatus: (status: AgentStatus) => void
}

/** The plugin initiates a connection only after being explicitly enabled. */
export function connectAgent({ token, port, dispatch, onStatus }: Connection): () => void {
  if (!validToken(token) || !Number.isInteger(port) || port < 1 || port > 65535 || !globalThis.crypto?.subtle) {
    onStatus('rejected')
    return () => {}
  }
  let stopped = false
  let socket: WebSocket | undefined
  let timer: ReturnType<typeof setTimeout>
  let delay = 500
  const connect = () => {
    if (stopped) return
    onStatus('connecting')
    try {
      socket = new WebSocket(`ws://127.0.0.1:${port}/mindroot/v1`)
    } catch {
      onStatus('rejected')
      return
    }
    const ws = socket
    ws.onopen = () => {
      if (stopped) return ws.close()
      const authenticate = handshake(ws, token, port, 'app', false, () => {
        if (stopped) return ws.close()
        delay = 500
        const reply = responder(ws, dispatch)
        ws.onmessage = e => { if (!stopped) void reply(e.data) }
        onStatus('connected')
      })
      ws.onmessage = e => authenticate(e.data)
    }
    ws.onclose = e => {
      if (stopped) return
      onStatus(e.code === 4003 || e.code === 4009 ? 'rejected' : 'disconnected')
      timer = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 3000)
    }
  }
  connect()
  return () => {
    stopped = true
    clearTimeout(timer)
    socket?.close()
  }
}
