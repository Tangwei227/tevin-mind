// @vitest-environment node
import { once } from 'node:events'
import { WebSocket, WebSocketServer } from 'ws'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startBridge } from '../server/mcp/bridge'
import { CALL_TIMEOUT, MAX_PENDING, MAX_REQUEST, responder, type Dispatch } from '../src/agent/wire'
import { connectAgent, type AgentStatus } from '../src/plugins/builtin/agent/connection'

const token = '12'.repeat(32)
const other = '34'.repeat(32)
const cleanup: Array<() => void> = []

beforeEach(() => {
  // The browser sets this header automatically. Exercise the actual ws networking stack.
  vi.stubGlobal('WebSocket', class extends WebSocket {
    constructor(url: string) { super(url, { origin: 'tauri://localhost' }) }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  while (cleanup.length) cleanup.pop()!()
  vi.unstubAllGlobals()
})

async function bridge(port = 0) {
  const b = await startBridge({ token, port })
  cleanup.push(b.close)
  return b
}
function plugin(port: number, dispatch: Dispatch, key = token) {
  const status: AgentStatus[] = []
  const stop = connectAgent({ port, token: key, dispatch, onStatus: s => status.push(s) })
  cleanup.push(stop)
  return { stop, status }
}
const until = async (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { interval: 10, timeout: 3000 })

describe('Mindroot loopback bridge', () => {
  it('authenticates before dispatch and returns results and errors, preserving order', async () => {
    const b = await bridge()
    await expect(b.call('read', {})).rejects.toThrow('not connected')
    const seen: string[] = []
    const deadlines: number[] = []
    const app = plugin(b.port, async (name, args, expires) => {
      deadlines.push(expires)
      if (name === 'fail') throw Error('Revision expired')
      seen.push(name)
      await new Promise(resolve => setTimeout(resolve, 10))
      seen.push('done')
      return args
    })
    await until(() => app.status.includes('connected'))
    const before = Date.now()
    await expect(Promise.all([b.call('edit', { text: '计划' }), b.call('read', {})])).resolves.toEqual([{ text: '计划' }, {}])
    expect(seen).toEqual(['edit', 'done', 'read', 'done'])
    expect(deadlines[0]).toBeGreaterThanOrEqual(before + CALL_TIMEOUT)
    expect(deadlines[1]).toBeLessThanOrEqual(Date.now() + CALL_TIMEOUT)
    await expect(b.call('fail', {})).rejects.toThrow('Revision expired')
    await expect(b.call('tooLarge', { text: 'x'.repeat(MAX_REQUEST) })).rejects.toThrow('1 MiB')
    expect(b.connected()).toBe(true)
    app.stop()
    await until(() => !b.connected())
  })

  it('fails closed for remote origins, browser peers, untrusted hosts, invalid ports and tokens', async () => {
    await expect(startBridge({ token: 'short', port: 0 })).rejects.toThrow('token')
    await expect(startBridge({ token, port: 65536 })).rejects.toThrow('port')
    const b = await bridge()
    for (const [path, origin, host] of [
      ['mindroot', 'https://127.0.0.1.evil.example', ''],
      ['mindroot', 'http://localhost:1420', 'evil.example'],
      ['mindroot', 'null', ''],
      ['mcp', 'http://localhost:1420', ''],
    ]) {
      const ws = new WebSocket(`ws://127.0.0.1:${b.port}/${path}/v1`, { origin, headers: host ? { host } : {} })
      const [e] = await once(ws, 'error')
      expect(e.message).toContain('401')
    }
    const wrong = plugin(b.port, vi.fn(), other)
    await until(() => wrong.status.includes('rejected'))
    expect(b.connected()).toBe(false)
    await expect(startBridge({ token: other, port: b.port })).rejects.toThrow('occupied')
    const valid = plugin(b.port, async () => 1)
    await until(() => valid.status.includes('connected'))
    const duplicate = plugin(b.port, async () => 2)
    await until(() => duplicate.status.includes('rejected'))
    await expect(b.call('read', {})).resolves.toBe(1)
  })

  it('never sends a token or runs a command for an unverified local listener', async () => {
    const fake = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    cleanup.push(() => fake.close())
    await once(fake, 'listening')
    const address = fake.address()
    if (typeof address === 'string' || !address) throw Error('Expected a TCP port')
    const frames: string[] = []
    fake.on('connection', (ws, req) => {
      frames.push(req.url!)
      ws.on('message', raw => {
        frames.push(raw.toString())
        ws.send(JSON.stringify({ id: 1, name: 'edit', args: {}, expires: Date.now() + 2000 }))
      })
    })
    const dispatch = vi.fn()
    const app = plugin(address.port, dispatch)
    await until(() => app.status.includes('rejected'))
    expect(frames).toHaveLength(2)
    expect(frames.join('')).not.toContain(token)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('drops pending writes on disconnection and never resends them after reconnect', async () => {
    const b = await bridge()
    const dispatch = vi.fn(() => new Promise<never>(() => {}))
    const app = plugin(b.port, dispatch)
    await until(b.connected)
    const calls = Promise.allSettled(Array.from({ length: MAX_PENDING }, () => b.call('edit', {})))
    await expect(b.call('edit', {})).rejects.toThrow('busy')
    await until(() => dispatch.mock.calls.length === 1)
    app.stop()
    expect((await calls).every(c => c.status === 'rejected')).toBe(true)
    const next = vi.fn(async () => 1)
    plugin(b.port, next)
    await until(b.connected)
    await b.call('read', {})
    expect(next).toHaveBeenCalledExactlyOnceWith('read', {}, expect.any(Number))
  })

  it('rejects an expired request or a repeated ID before the plugin can perform a write', async () => {
    const socket = { readyState: 1, send: vi.fn(), close: vi.fn(), addEventListener: vi.fn() }
    const dispatch = vi.fn(async () => true)
    const receive = responder(socket, dispatch)
    const request = (id: number, expires: number) => JSON.stringify({ id, name: 'edit', args: {}, expires })
    await receive(request(1, Date.now() - 1))
    expect(dispatch).not.toHaveBeenCalled()
    expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('expired'))
    const valid = request(2, Date.now() + 1000)
    await receive(valid)
    await receive(valid)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(socket.close).toHaveBeenCalledWith(4002)
  })

  it('expires an in-flight operation and clears its queue', async () => {
    const b = await bridge()
    const app = plugin(b.port, () => new Promise<never>(() => {}))
    await until(() => app.status.includes('connected'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pending = Promise.allSettled([b.call('first', {}), b.call('later', {})])
    vi.advanceTimersByTime(CALL_TIMEOUT + 1)
    vi.useRealTimers()
    const calls = await pending
    expect(calls).toMatchObject([{ status: 'rejected', reason: { message: expect.stringContaining('timed out') } }, { status: 'rejected' }])
    expect(b.connected()).toBe(false)
  })

  it('skips cancelled writes and drains a dispatched call before sending its successor', async () => {
    const b = await bridge()
    let finish!: () => void
    const held = new Promise<void>(resolve => { finish = resolve })
    const seen: string[] = []
    plugin(b.port, async name => {
      seen.push(name)
      if (name === 'first') await held
      return name
    })
    await until(b.connected)
    await expect(b.call('never', {}, AbortSignal.abort())).rejects.toThrow('cancelled')
    const active = new AbortController()
    const queued = new AbortController()
    const first = b.call('first', {}, active.signal)
    const skipped = b.call('skipped', {}, queued.signal)
    const last = b.call('last', {})
    await until(() => seen.length === 1)
    queued.abort()
    active.abort()
    await expect(skipped).rejects.toThrow('cancelled')
    await expect(first).rejects.toThrow('cancelled')
    expect(seen).toEqual(['first'])
    finish()
    await expect(last).resolves.toBe('last')
    expect(seen).toEqual(['first', 'last'])
    expect(b.connected()).toBe(true)
  })

  it('forwards cancellation to remove a peer write waiting in the owner queue', async () => {
    const owner = await bridge()
    let finish!: () => void
    const held = new Promise<void>(resolve => { finish = resolve })
    const seen: string[] = []
    plugin(owner.port, async name => {
      seen.push(name)
      if (name === 'hold') await held
      return name
    })
    await until(owner.connected)
    const peer = await bridge(owner.port)
    const first = owner.call('hold', {})
    await until(() => seen.length === 1)
    const sent = vi.spyOn(WebSocket.prototype, 'send')
    const abort = new AbortController()
    const skipped = peer.call('skipped', {}, abort.signal)
    const next = peer.call('next', {})
    abort.abort()
    await expect(skipped).rejects.toThrow('cancelled')
    // The peer only forwards "next" once the owner has acknowledged cancellation.
    await until(() => sent.mock.calls.some(([data]) => typeof data === 'string' && data.includes('"name":"next"')))
    finish()
    await expect(Promise.all([first, next])).resolves.toEqual(['hold', 'next'])
    expect(seen).toEqual(['hold', 'next'])
    expect(peer.connected()).toBe(true)
  })

  it('shares one plugin with another authenticated stdio process, then takes over after owner exit', async () => {
    const owner = await bridge()
    const peer = await bridge(owner.port)
    expect(peer.connected()).toBe(false)
    const dispatch = vi.fn(async (name: string) => name)
    plugin(owner.port, dispatch)
    await until(peer.connected)
    const another = await bridge(owner.port)
    expect(another.connected()).toBe(true)
    another.close()
    await expect(Promise.all([owner.call('A', {}), peer.call('B', {})])).resolves.toEqual(['A', 'B'])
    owner.close()
    await until(() => !peer.connected())
    await until(peer.connected)
    await expect(peer.call('C', {})).resolves.toBe('C')
    expect(dispatch).toHaveBeenCalledTimes(3)
  })
})
