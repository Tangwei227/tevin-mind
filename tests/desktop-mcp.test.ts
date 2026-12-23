import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktopRpc } from '../src/agent/desktopRpc'
import { createDoc } from '../src/core/tree'
import { closeDoc, openDoc, useDoc } from '../src/state/doc'
import { DesktopHub, keepHubRunning } from '../src/plugins/builtin/agent/desktop'
import type { PluginContext } from '../src/plugins/types'

const events = vi.hoisted(() => ({ listen: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => events)
afterEach(() => {
  closeDoc()
  vi.clearAllMocks()
})

const request = (method: string, params: object = {}) => ({ id: 1, jsonrpc: '2.0', method, params })
const tool = (name: string, args = {}) => request('tools/call', { name: 'mindroot_' + name, arguments: args })

describe('Embedded desktop MCP', () => {
  it('can initialize before authorization without revealing a title, note or selection', async () => {
    const ctx = {} as PluginContext
    openDoc(createDoc('Private title'))
    const locked = { read: false, write: false, library: false }
    const init = await desktopRpc(ctx, locked, request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    }))
    expect(init).toMatchObject({ id: 1, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'tevin-mind' } } })
    const responses = await Promise.all([
      desktopRpc(ctx, locked, tool('status')),
      desktopRpc(ctx, locked, tool('read_map')),
      desktopRpc(ctx, locked, request('resources/read', { uri: 'mindroot://current' })),
      desktopRpc(ctx, { ...locked, read: true }, tool('read_map')),
    ])
    expect(JSON.stringify(responses.slice(0, 3))).not.toContain('Private title')
    expect(responses[0]).toMatchObject({ result: { structuredContent: { permissions: { read: false } } } })
    expect(responses[1]).toMatchObject({ result: { isError: true } })
    expect(responses[2]).toHaveProperty('error')
    expect(responses[3]).toMatchObject({ result: { structuredContent: { map: { title: 'Private title' } } } })
    const denied = await desktopRpc(ctx, { ...locked, read: true }, tool('edit', {
      mapId: useDoc.getState().doc!.meta.id, operations: [{ op: 'add', text: 'Denied' }],
    }))
    expect(denied).toMatchObject({ result: { isError: true } })
  })

  it('starts and stops independently, persists scoped grants and cancels queued requests on revocation', async () => {
    let prefs: object = {}
    const unlisten = vi.fn()
    events.listen.mockResolvedValue(unlisten)
    const invoke = vi.fn(async (cmd: string, args: object) => {
      if (cmd === 'hub_start') return { ...args, port: 37659, devices: [] }
    })
    const ctx = {
      native: { invoke },
      settings: { get: async (base: object) => ({ ...base, ...prefs }), set: async (cfg: object) => { prefs = cfg } },
    } as unknown as PluginContext
    const hub = new DesktopHub(ctx)
    await hub.init()
    expect(invoke).toHaveBeenCalledWith('hub_start', { mcp: true, web: false })
    expect(hub.useState.getState().prefs.read).toBe(false)
    await hub.change({ read: true, write: true, library: true, keepAlive: true, web: true, auto: false })
    expect(keepHubRunning()).toBe(true)
    openDoc(createDoc('Confidential'))
    const deliver = events.listen.mock.calls[0][1]
    deliver({ payload: { id: 'queued', kind: 'mcp', input: tool('read_map'), expires: Date.now() + 20000 } })
    await hub.change({ read: false })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('hub_reply', expect.objectContaining({
      id: 'queued', result: null, error: expect.stringMatching(/revoked/i),
    })))
    expect(prefs).toMatchObject({ native: { read: false, write: false, library: false } })
    await hub.dispose()
    expect(unlisten).toHaveBeenCalled()
    expect(keepHubRunning()).toBe(false)
    expect(invoke).toHaveBeenLastCalledWith('hub_start', { mcp: false, web: false })
    const reopened = new DesktopHub(ctx)
    await reopened.init()
    expect(invoke).toHaveBeenLastCalledWith('hub_start', { mcp: false, web: true })
    await reopened.dispose()
  })
})
