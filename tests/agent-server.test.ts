// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { expect, it } from 'vitest'
import { startBridge } from '../server/mcp/bridge'
import { tools } from '../src/agent/tools'

it('registers absolute stdio paths, reuses a private key and starts outside the repository', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mindroot mcp-'))
  const entry = resolve('server/mcp/index.mjs')
  const env = { HOME: home, USERPROFILE: home, MINDROOT_MCP_TOKEN: '' }
  const cli = (...args: string[]) => spawnSync(process.execPath, [entry, ...args], {
    cwd: home, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 8000,
  })
  try {
    const first = cli()
    expect(first.status).toBe(1)
    expect(first.stdout).toBe('')
    expect(first.stderr).toContain('mcp:setup')
    const setup = cli('--setup')
    expect(setup.status).toBe(0)
    expect(setup.stdout).toContain(JSON.stringify(entry))
    const path = join(home, '.config', 'tevin-mind', 'mcp.key')
    const token = readFileSync(path, 'utf8').trim()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o077).toBe(0)
    expect(cli('--setup').stdout).toBe(setup.stdout)
    const bridge = await startBridge({ token, port: 0 })
    const client = new Client({ name: 'setup-test', version: '1.0' })
    try {
      await client.connect(new StdioClientTransport({
        command: process.execPath, args: [entry], cwd: home, env: { ...env, MINDROOT_MCP_PORT: String(bridge.port) },
      }))
      const catalog = await client.listTools()
      expect(catalog.tools.map(t => t.name)).toEqual(Object.keys(tools))
      expect(JSON.stringify(catalog)).not.toContain(token)
      expect((await client.listResources()).resources.map(r => r.uri)).toEqual(['mindroot://current', 'mindroot://library'])
    } finally {
      await client.close()
      bridge.close()
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}, 20000)
