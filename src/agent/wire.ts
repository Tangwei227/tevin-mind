/** Shared by the desktop/web plugin and the local stdio process. No app-state imports. */
export const AGENT_PORT = 37658
export const MAX_REQUEST = 1024 * 1024
export const MAX_RESPONSE = 16 * MAX_REQUEST
export const CALL_TIMEOUT = 45_000
export const MAX_PENDING = 8
const encoder = new TextEncoder()
export const fits = (text: string, limit: number) => text.length <= limit && encoder.encode(text).length <= limit
export const validToken = (token: unknown): token is string => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)

interface Socket {
  readyState: number
  send(text: string): void
  close(code: number): void
  addEventListener(type: 'close', listener: () => void): void
}

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const bytes = (s: string) => Uint8Array.from(s.match(/../g)!, pair => parseInt(pair, 16))

/**
 * Authenticate both ends before accepting RPC. Bind each proof to the endpoint, role
 * and both random nonces. The token is never in a URL, console message or frame.
 */
export function handshake(socket: Socket, token: string, port: number, role: 'app' | 'peer', server: boolean, ready: () => void) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)))
  const timer = setTimeout(() => socket.close(4003), 5000)
  socket.addEventListener('close', () => clearTimeout(timer))
  let step = 0
  let busy = false
  let context = ''
  if (!server) socket.send(nonce)
  const process = async (raw: unknown) => {
    if (typeof raw !== 'string' || raw.length > 129) throw Error()
    if (!server && step === 1) {
      if (raw !== 'ready') throw Error()
    } else {
      const key = await crypto.subtle.importKey('raw', bytes(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
      const proof = async (side: string) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(context + side))))
      const verify = async (side: string, signature: string) => validToken(signature)
        && crypto.subtle.verify('HMAC', key, bytes(signature), encoder.encode(context + side))

      if (step === 0) {
        const [other, signature] = raw.split('.')
        if (!validToken(other) || raw.length !== (server ? 64 : 129)) throw Error()
        const [client, host] = server ? [other, nonce] : [nonce, other]
        context = `mindroot-v1:${port}:${role}:${client}:${host}:`
        if (server) socket.send(nonce + '.' + await proof('server'))
        else {
          if (!await verify('server', signature)) throw Error()
          socket.send(await proof('client'))
        }
        step++
        return
      }
      if (!await verify('client', raw)) throw Error()
    }
    clearTimeout(timer)
    if (socket.readyState === 1) ready() // Server acknowledges with "ready" after accepting the session.
  }
  return (raw: unknown) => {
    if (busy) return socket.close(4003)
    busy = true
    void process(raw).catch(() => socket.close(4003)).finally(() => { busy = false })
  }
}

export type Dispatch = (name: string, args: Record<string, unknown>, expires: number) => Promise<unknown>

/** Only a single request is sent at a time. Reject repeated/out-of-order IDs, expired
 * requests (e.g. a sleeping window), and overlapping calls instead of buffering writes. */
export function responder(socket: Socket, dispatch: Dispatch) {
  let last = 0
  let busy = false
  return async (raw: unknown) => {
    if (socket.readyState !== 1) return
    try {
      if (busy || typeof raw !== 'string' || !fits(raw, MAX_REQUEST)) throw Error()
      const { id, name, args, expires } = JSON.parse(raw)
      if (!Number.isSafeInteger(id) || id <= last || typeof name !== 'string' || !name ||
        !args || typeof args !== 'object' || Array.isArray(args) || !Number.isSafeInteger(expires)) throw Error()
      last = id
      busy = true
      let reply: string
      try {
        if (Date.now() >= expires) throw Error('Mindroot request expired before dispatch.')
        const result = await dispatch(name, args, Math.min(expires, Date.now() + CALL_TIMEOUT))
        reply = JSON.stringify({ id, result: result ?? null })
        if (!fits(reply, MAX_RESPONSE)) throw Error('Mindroot result exceeds 16 MiB. Request a smaller range or image.')
      } catch (error) {
        reply = JSON.stringify({ id, error: (error instanceof Error ? error.message : 'Mindroot tool failed.').slice(0, 2048) })
      }
      busy = false
      if (socket.readyState === 1) socket.send(reply)
    } catch {
      socket.close(4002)
    }
  }
}
