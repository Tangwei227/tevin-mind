import type { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import {
  AGENT_PORT, CALL_TIMEOUT, MAX_PENDING, MAX_REQUEST, MAX_RESPONSE,
  fits, handshake, responder, validToken,
} from '../../src/agent/wire'

const localOrigin = /^(?:tauri:\/\/localhost|https?:\/\/(?:tauri\.localhost|localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?)$/
const disconnected = 'Mindroot is not connected. Open Settings → Agent and check the port and pairing token.'
const interrupted = 'Mindroot disconnected. Check the map before retrying an edit.'
const cancelled = 'Mindroot call cancelled. An edit already dispatched may finish. Check the map before retrying.'

interface Job {
  id: number
  text: string
  expires: number
  source?: WebSocket
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

/** Each port has one owner with one live app. Other stdio processes using the same
 * token can forward calls to that owner. All writes use the same bounded, ordered queue. */
export async function startBridge({ token, port = AGENT_PORT }: { token: string; port?: number }) {
  if (!validToken(token)) throw Error('The Mindroot pairing token must be 64 lowercase hex characters.')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid Mindroot bridge port.')

  let server: WebSocketServer | undefined
  let peer: WebSocket | undefined
  let remote: WebSocket | undefined
  const peers = new Set<WebSocket>()
  let stopped = false
  let online = false
  let sequence = 0
  let pending: Job[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const connected = () => !stopped && online && remote?.readyState === WebSocket.OPEN

  function setOnline(value: boolean) {
    online = value
    if (!value) {
      clearTimeout(timer)
      timer = undefined
      for (const job of pending) job.reject(Error(interrupted))
      pending = []
    }
    for (const ws of peers) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ online }))
    }
  }

  function sendNext() {
    if (timer || !remote || !connected()) return
    while (pending.length) {
      const job = pending[0]
      const remaining = job.expires - Date.now()
      if (remaining <= 0 || (job.source && job.source.readyState !== WebSocket.OPEN)) {
        pending.shift()
        job.reject(Error('Mindroot call expired before dispatch.'))
        continue
      }
      timer = setTimeout(() => {
        job.reject(Error('Mindroot timed out. Check the map before retrying an edit.'))
        // A late reply must not be attributed to a later request. Never retry writes.
        remote?.terminate()
        setOnline(false)
      }, remaining)
      remote.send(job.text)
      return
    }
  }

  async function call(name: string, args: Record<string, unknown>, signal?: AbortSignal, expires = Date.now() + CALL_TIMEOUT, source?: WebSocket) {
    if (signal?.aborted) throw Error(cancelled)
    if (!connected()) throw Error(disconnected)
    if (pending.length >= MAX_PENDING) throw Error('Mindroot is busy. Wait for pending calls to complete.')
    const id = ++sequence
    const text = JSON.stringify({ id, name, args, expires })
    if (!fits(text, MAX_REQUEST)) throw Error('Mindroot request exceeds 1 MiB. Split it into smaller operations.')
    const cancel = () => {
      const index = pending.findIndex(job => job.id === id)
      if (index < 0) return
      pending[index].reject(Error(cancelled))
      if (index > 0 || !timer) pending.splice(index, 1)
      // The owner's queue may still hold this peer's request. The peer protocol
      // has one outstanding call per socket, so cancellation is ordered before
      // the next call. Keep the active slot until its reply or timeout, even if
      // its caller stopped waiting: never overlap or replay a dispatched edit.
      else if (remote === peer && peer?.readyState === WebSocket.OPEN) peer.send('cancel')
    }
    try {
      return await new Promise<unknown>((resolve, reject) => {
        pending.push({ id, text, expires, source, resolve, reject })
        signal?.addEventListener('abort', cancel, { once: true })
        sendNext()
      })
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }

  function attach(ws: WebSocket, joined?: () => void) {
    remote = ws
    ws.onmessage = ({ data }) => {
      if (remote !== ws || stopped) return
      try {
        if (typeof data !== 'string') throw Error()
        const frame = JSON.parse(data)
        if (joined && typeof frame.online === 'boolean') {
          setOnline(frame.online)
          return joined()
        }
        const job = pending[0]
        if (!job || job.id !== frame.id) return // late reply after a peer reported app disconnection
        if (!('result' in frame) && typeof frame.error !== 'string') throw Error()
        clearTimeout(timer)
        timer = undefined
        pending.shift()
        if (typeof frame.error === 'string') job.reject(Error(frame.error))
        else job.resolve(frame.result)
        sendNext()
      } catch {
        ws.terminate()
      }
    }
    ws.on('close', () => {
      if (remote !== ws) return
      remote = undefined
      setOnline(false)
    })
    if (!joined) setOnline(true)
  }

  async function listen() {
    const wss = new WebSocketServer({
      host: '127.0.0.1', port, perMessageDeflate: false, maxPayload: MAX_RESPONSE,
      verifyClient: ({ req }: { req: IncomingMessage }) => {
        if (stopped || wss.clients.size >= 12 || req.headers.host !== `127.0.0.1:${req.socket.localPort}`) return false
        if (req.url === '/mcp/v1') return req.headers.origin === undefined // Node peers only
        return req.url === '/mindroot/v1' && localOrigin.test(req.headers.origin ?? '')
      },
    })
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', resolve)
      wss.on('error', reject)
    })
    if (stopped) return wss.close()
    server = wss
    const address = wss.address()
    if (address && typeof address !== 'string') port = address.port
    wss.on('connection', (ws, req) => {
      ws.on('error', () => ws.terminate())
      const role = req.url === '/mcp/v1' ? 'peer' : 'app'
      const authenticate = handshake(ws, token, port, role, true, () => {
        if (stopped || (role === 'app' && remote)) return ws.close(4009)
        ws.send('ready')
        if (role === 'app') return attach(ws)
        peers.add(ws)
        let active: AbortController | undefined
        ws.on('close', () => {
          peers.delete(ws)
          active?.abort()
        })
        const forward = responder(ws, async (name, args, expires) => {
          active = new AbortController()
          try {
            return await call(name, args, active.signal, expires, ws)
          } finally {
            active = undefined
          }
        })
        ws.onmessage = e => {
          if (e.data === 'cancel') active?.abort()
          else void forward(e.data)
        }
        ws.send(JSON.stringify({ online }))
      })
      ws.onmessage = e => authenticate(e.data)
    })
  }

  async function join() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/mcp/v1`, { handshakeTimeout: 3000, maxPayload: MAX_RESPONSE })
    peer = ws
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => ws.terminate(), 6000)
      ws.on('error', () => ws.terminate())
      ws.once('close', () => {
        clearTimeout(timeout)
        reject(Error(`Port ${port} is occupied. Use the same Mindroot pairing token or choose another port.`))
      })
      ws.onopen = () => {
        const authenticate = handshake(ws, token, port, 'peer', false, () => {
          // Don't report initial connectivity until the owner has sent app status.
          attach(ws, () => {
            clearTimeout(timeout)
            resolve()
          })
        })
        ws.onmessage = e => authenticate(e.data)
      }
    })
    // A surviving stdio process takes over the port when the owner exits.
    ws.once('close', () => {
      if (!stopped) void bind().catch(() => setOnline(false))
    })
  }

  async function bind() {
    try {
      await listen()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || stopped) throw error
      await join()
    }
  }

  await bind()
  return {
    port,
    connected,
    call: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => call(name, args, signal),
    close() {
      if (stopped) return
      stopped = true
      setOnline(false)
      peer?.terminate()
      server?.clients.forEach(ws => ws.terminate())
      server?.close()
    },
  }
}
