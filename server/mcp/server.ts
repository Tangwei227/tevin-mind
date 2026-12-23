import { setTimeout as delay } from 'node:timers/promises'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMcpServer } from '../../src/agent/protocol'
import { tools } from '../../src/agent/tools'
import { AGENT_PORT } from '../../src/agent/wire'
import { startBridge } from './bridge'

export async function serve(token: string, port = AGENT_PORT) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid MINDROOT_MCP_PORT')
  const bridge = await startBridge({ token, port })
  // An already paired plugin can be waiting on its reconnect timer. Keep MCP
  // discovery immediate and give it one reconnect interval on cold start.
  const readyBy = Date.now() + 3500
  async function waitForApp(signal: AbortSignal) {
    while (!bridge.connected() && Date.now() < readyBy) await delay(75, undefined, { signal })
    signal.throwIfAborted()
  }
  const server = createMcpServer(async (name, args, signal) => {
    if (tools[name].access === 'read') await waitForApp(signal)
    if (name === 'mindroot_status' && !bridge.connected()) {
      return { connected: false, port, hint: 'Open Mindroot → Settings → Agents & connections → Standalone MCP server and connect with the pairing key from pnpm mcp:setup.' }
    }
    return bridge.call(name, args, signal)
  })
  server.onclose = () => bridge.close()
  // The stdio transport doesn't own the loopback listener. Close it when the client exits.
  process.stdin.once('end', () => { void server.close() })
  await server.connect(new StdioServerTransport())
}
