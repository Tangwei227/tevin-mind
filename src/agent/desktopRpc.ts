import { JSONRPCRequestSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { createMcpServer } from './protocol'
import { dispatchAgent } from './dispatch'
import type { Access } from './read'
import type { PluginContext } from '../plugins/types'

// A Rust adapter forwards requests from independent stdio clients. A reply is scoped to its
// own transport so two clients using the same JSON-RPC id cannot see each other's data.
export async function desktopRpc(ctx: PluginContext, access: Access & { read: boolean }, input: unknown) {
  const request = JSONRPCRequestSchema.safeParse(input)
  if (!request.success) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
  const server = createMcpServer(async (name, args, signal) => {
    const active = () => !signal.aborted && (access.active?.() ?? true)
    if (!access.read) {
      if (name === 'mindroot_status') return { connected: true, permissions: { read: false, write: false, library: false }, hint: 'Allow access in Mindroot → Settings → Agents & connections.' }
      throw new Error('Map access is off. Enable it in Mindroot → Settings → Agents & connections.')
    }
    return dispatchAgent(ctx, { ...access, active }, name, args)
  })
  let send!: (value: JSONRPCMessage) => void
  let fail!: (reason: Error) => void
  const result = new Promise<JSONRPCMessage>((resolve, reject) => { send = resolve; fail = reject })
  const transport: Transport = { async start() {}, async close() {}, async send(message) { send(message) } }
  server.onerror = fail
  await server.connect(transport)
  const timer = setTimeout(() => fail(new Error('Request timed out. Check the current map before retrying.')), 44000)
  try {
    transport.onmessage!(request.data)
    return await result
  } finally {
    clearTimeout(timer)
    await server.close()
  }
}
