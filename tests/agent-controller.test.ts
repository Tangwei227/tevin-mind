import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchAgent } from '../src/agent/dispatch'
import { AGENT_PORT } from '../src/agent/wire'
import { connectAgent } from '../src/plugins/builtin/agent/connection'
import { AgentController } from '../src/plugins/builtin/agent/controller'
import type { PluginContext } from '../src/plugins/types'

vi.mock('../src/plugins/builtin/agent/connection', () => ({ connectAgent: vi.fn() }))
vi.mock('../src/agent/dispatch', () => ({ dispatchAgent: vi.fn() }))

const key = 'e'.repeat(64)
const readOnly = { port: AGENT_PORT, write: false, library: false }
const full = { port: AGENT_PORT + 1, write: true, library: true }
const mockSocket = vi.mocked(connectAgent)
const mockDispatch = vi.mocked(dispatchAgent)
const future = () => Date.now() + 10000

function setup(initial: object = {}, keyInStore: string | null = null) {
  let cfg = initial
  let token = keyInStore
  const secrets = {
    get: vi.fn(async () => token),
    set: vi.fn(async (_key: string, value: string) => { token = value }),
    remove: vi.fn(async () => { token = null }),
  }
  const settings = {
    get: async <T extends object>(defaults: T) => ({ ...defaults, ...cfg }),
    set: vi.fn(async (value: object) => { cfg = value }),
  }
  const ctx = { settings, secrets } as unknown as PluginContext
  return { secrets, settings, controller: new AgentController(ctx), ctx }
}

beforeEach(() => {
  mockSocket.mockReset().mockImplementation(({ onStatus }) => {
    onStatus('connected')
    return vi.fn()
  })
  mockDispatch.mockReset().mockResolvedValue('ok')
})

describe('Agent pairing', () => {
  it('does not access secrets or connect by default, and only stores the key in secrets', async () => {
    const { controller, secrets, settings } = setup()
    await controller.init()
    expect(controller.useState.getState()).toMatchObject({ ...readOnly, status: 'off', paired: false })
    expect(secrets.get).not.toHaveBeenCalled()
    expect(mockSocket).not.toHaveBeenCalled()
    await controller.connect(readOnly, key)
    expect(secrets.set).toHaveBeenCalledWith('token', key)
    expect(settings.set).toHaveBeenLastCalledWith({ ...readOnly, enabled: true, paired: true })
    expect(JSON.stringify(settings.set.mock.calls)).not.toContain(key)
    expect(JSON.stringify(controller.useState.getState())).not.toContain(key)
    const { dispatch } = mockSocket.mock.calls[0][0]
    await expect(dispatch('mindroot_status', {}, future())).resolves.toBe('ok')
    expect(mockDispatch.mock.calls[0][1]).toMatchObject({ write: false, library: false })
  })

  it('revokes old permissions while reconnecting and rejects stale callbacks after disconnect and disposal', async () => {
    const { controller, secrets } = setup({ ...full, enabled: true }, key)
    await controller.init()
    const first = mockSocket.mock.calls[0][0]
    await first.dispatch('mindroot_edit', {}, future())
    const access = mockDispatch.mock.calls[0][1]
    expect(access.active!()).toBe(true)
    const reconnect = controller.connect(readOnly)
    expect(access.active!()).toBe(false)
    expect(mockSocket.mock.results[0].value).toHaveBeenCalledOnce()
    await reconnect
    first.onStatus('rejected')
    expect(controller.useState.getState().status).toBe('connected')
    await expect(first.dispatch('mindroot_edit', {}, future())).rejects.toThrow(/ended/)
    const second = mockSocket.mock.calls[1][0]
    await second.dispatch('mindroot_status', {}, future())
    expect(mockDispatch.mock.calls[1][1]).toMatchObject({ write: false, library: false })
    await controller.disconnect()
    expect(secrets.remove).not.toHaveBeenCalled()
    await expect(second.dispatch('mindroot_status', {}, future())).rejects.toThrow(/ended/)
    await controller.connect(readOnly)
    controller.dispose()
    await expect(mockSocket.mock.calls[2][0].dispatch('mindroot_status', {}, future())).rejects.toThrow(/ended/)
    expect(mockDispatch).toHaveBeenCalledTimes(2)
  })

  it('drops expired requests and invalidates in-flight work on socket reconnect', async () => {
    const { controller } = setup()
    await controller.connect(readOnly, key)
    const socket = mockSocket.mock.calls[0][0]
    await expect(socket.dispatch('mindroot_status', {}, Date.now() - 1)).rejects.toThrow(/expired/)
    expect(mockDispatch).not.toHaveBeenCalled()
    mockDispatch.mockImplementationOnce(async (_, access) => {
      socket.onStatus('disconnected')
      socket.onStatus('connected')
      expect(access.active!()).toBe(false)
      return 'stale result'
    })
    await expect(socket.dispatch('mindroot_status', {}, future())).rejects.toThrow(/ended/)
    await expect(socket.dispatch('mindroot_status', {}, future())).resolves.toBe('ok')
  })

  it('resets access on disconnect, forgets the key on request and rejects malformed saved settings', async () => {
    const { controller, ctx, settings, secrets } = setup()
    await controller.connect(full, key)
    await controller.disconnect()
    const next = new AgentController(ctx)
    await next.init()
    expect(next.useState.getState()).toMatchObject({ status: 'off', paired: true, write: false, library: false, port: full.port })
    expect(secrets.get).not.toHaveBeenCalled()
    await next.disconnect(true)
    expect(secrets.remove).toHaveBeenCalledWith('token')
    expect(settings.set).toHaveBeenLastCalledWith({ ...readOnly, enabled: false, paired: false })
    const invalid = setup({ ...full, enabled: true, port: 22 }, key)
    await invalid.controller.init()
    expect(invalid.controller.useState.getState()).toMatchObject({ status: 'off', error: 'port' })
    expect(mockSocket).toHaveBeenCalledOnce()
  })

  it('never starts a connection after disposal or a storage failure, and redacts secret-store errors', async () => {
    const { controller, secrets } = setup({ ...full, enabled: true }, key)
    secrets.get.mockImplementationOnce(async () => {
      controller.dispose()
      return key
    })
    await controller.init()
    const broken = setup()
    broken.secrets.set.mockRejectedValueOnce(new Error(key))
    await broken.controller.connect(full, key)
    expect(broken.controller.useState.getState()).toMatchObject({ status: 'off', error: 'storage' })
    expect(JSON.stringify(broken.controller.useState.getState())).not.toContain(key)
    expect(mockSocket).not.toHaveBeenCalled()
  })

  it('stops auto-connect if forgetting the key fails and still removes the key if settings are unavailable', async () => {
    const unavailable = setup({ ...full, enabled: true }, key)
    await unavailable.controller.init()
    unavailable.secrets.remove.mockRejectedValueOnce(new Error('Locked'))
    await unavailable.controller.disconnect(true)
    expect(unavailable.controller.useState.getState()).toMatchObject({ status: 'off', error: 'storage', paired: true })
    expect(unavailable.settings.set).toHaveBeenCalledWith({ ...readOnly, port: full.port, enabled: false, paired: true })
    unavailable.settings.set.mockRejectedValueOnce(new Error('Disk full'))
    await unavailable.controller.disconnect(true)
    expect(await unavailable.secrets.get()).toBeNull()
    expect(unavailable.controller.useState.getState()).toMatchObject({ status: 'off', error: 'storage', paired: false })
  })
})
