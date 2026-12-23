#!/usr/bin/env node
// A plain Node entry point makes the command independent of PATH and Codex's cwd.
// stdout belongs to MCP except when the user explicitly runs a setup command.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'

const entry = fileURLToPath(import.meta.url)
const path = join(homedir(), '.config', 'tevin-mind', 'mcp.key')
const mode = process.argv[2]
const setup = mode === '--setup' || mode === '--codex'
function getKey() {
  if (process.env.MINDROOT_MCP_TOKEN && !setup) return process.env.MINDROOT_MCP_TOKEN
  if (setup) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    try {
      writeFileSync(path, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) throw new Error('Run pnpm mcp:setup from the Tevin Mind repository to pair the app first.')
  if (!stat.isFile() || (process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid()))) {
    throw new Error('Expected a private, user-owned MCP key file at ' + path)
  }
  return readFileSync(path, 'utf8').trim()
}

try {
  const token = getKey()
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('The MCP key must be 64 lowercase hex characters.')
  if (setup) {
    if (mode === '--codex') {
      const result = spawnSync('codex', ['mcp', 'add', 'tevin-mind', '--', process.execPath, entry], { stdio: 'inherit' })
      if (result.error || result.status !== 0) throw new Error('Could not register with Codex. Run pnpm mcp:setup for manual configuration.')
    } else {
      console.log('[mcp_servers.tevin-mind]\ncommand = ' + JSON.stringify(process.execPath) + '\nargs = [' + JSON.stringify(entry) + ']')
    }
    console.log('\nMindroot → Settings → Agent (MCP) → Pairing key\n配对密钥仅供本机使用，请勿发到聊天或提交到仓库。\n' + token)
  } else {
    const { serve } = await tsImport('./server.ts', import.meta.url)
    await serve(token, process.env.MINDROOT_MCP_PORT ? Number(process.env.MINDROOT_MCP_PORT) : undefined)
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
