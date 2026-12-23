import { randomBytes } from 'node:crypto'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { expect, test, type Page } from '@playwright/test'
import { newMap, node } from './helpers'

// Exercise the public executable and actual plugin, without accessing the user's
// Codex profile, pairing file, running desktop app, or saved browser data.
async function start() {
  const listener = createServer()
  await new Promise<void>(ok => listener.listen(0, '127.0.0.1', ok))
  const port = String((listener.address() as AddressInfo).port)
  await new Promise<void>(ok => listener.close(() => ok()))
  const token = randomBytes(32).toString('hex')
  const client = new Client({ name: 'mindroot-e2e', version: '1.0' })
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('server/mcp/index.mjs')],
    env: { MINDROOT_MCP_PORT: port, MINDROOT_MCP_TOKEN: token },
  }))
  const call = async (name: string, input: Record<string, unknown> = {}, error = false) => {
    const res = await client.callTool({ name: 'mindroot_' + name, arguments: input })
    const content = (res.content as { type: string; text: string; data?: string }[])[0]
    expect(!!res.isError, content.text?.slice(0, 300)).toBe(error)
    return error ? content.text : res.structuredContent ?? (content.type === 'image' ? content : content.text)
  }
  const pair = async (page: Page, allow: boolean) => {
    await page.keyboard.press('Control+,')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Agents & connections').click()
    await page.getByText('Standalone MCP server', { exact: true }).click()
    await page.getByLabel('Pairing key', { exact: true }).fill(token)
    await page.getByLabel('Port', { exact: true }).fill(port)
    if (allow) {
      await page.getByLabel('Allow edits', { exact: true }).check()
      await page.getByLabel('Access all maps', { exact: true }).check()
    }
    await button('Save and connect').click()
    await expect(page.getByRole('status', { name: 'Agent connection' })).toHaveText('Connected')
    await button('Close').click()
  }
  return { client, call, pair }
}

test('MCP stdio pairs read-only, respects scope and can be revoked', async ({ page }) => {
  await newMap(page)
  const { client, pair, call } = await start()
  try {
    expect((await client.listTools()).tools.map(t => t.name)).toContain('mindroot_edit')
    expect(await call('status')).toMatchObject({ connected: false })
    await pair(page, false)
    const status = await call('status') as { map: { id: string } }
    expect(status).toMatchObject({ connected: true, permissions: { write: false, library: false } })
    expect(await call('list_maps', {}, true)).toMatch(/library access/i)
    expect(await call('read_map', { mapId: 'someothermap' }, true)).toMatch(/current map/i)
    expect(await call('history', { mapId: status.map.id, action: 'undo' }, true)).toMatch(/read.only/i)
    const { contents } = await client.readResource({ uri: 'mindroot://current' })
    expect(JSON.parse('text' in contents[0] ? contents[0].text : '{}').nodes).toHaveLength(5)
    await page.getByRole('button', { name: 'Agent connection settings' }).click()
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
    await expect(page.getByRole('status', { name: 'Agent connection' })).toHaveText('Off')
    await expect.poll(async () => await call('status')).toMatchObject({ connected: false })
  } finally { await client.close() }
})

test('MCP edits a real map atomically, rejects stale versions, exports PNG, persists and restores', async ({ page }) => {
  await newMap(page)
  const { client, pair, call } = await start()
  try {
    await pair(page, true)
    const initial = await call('status') as { map: {id:string} }
    const created = await call('create_map', { markdown: '# Agent demo\n- [] Plan\n- [x] Research' }) as { mapId: string; revision: string }
    const { mapId } = created
    await expect(node(page, 'Agent demo')).toBeVisible()
    const edit = { mapId, expectedRevision: created.revision, operations: [
      { op: 'add', text: 'Delivery', as: 'item' }, { op: 'update', id: '$item', changes: { done: false, notes: 'draft', tags: ['next'] } },
      { op: 'add', parentId: '$item', text: 'Docs' }, { op: 'map', changes: { themeId: 'minimal', layout: 'right' } },
    ] }
    const result = await call('edit', edit) as { created: {item:string} }
    await expect(node(page, 'Delivery')).toBeVisible()
    expect(await call('edit', edit, true)).toMatch(/stale/i)
    expect(await call('edit', { mapId, operations: [{op:'add',text:'Rollback'}, {op:'remove',id:'$root'}] }, true)).toContain('Operation 2')
    await expect(node(page, 'Rollback')).toHaveCount(0)
    expect(await call('tasks', { mapId, done: false })).toMatchObject({ total: 2 })
    expect(await call('search', { allMaps: true, query: 'draft' })).toMatchObject({ total: 1 })
    await call('select', { mapId, ids: [result.created.item] })
    await expect(node(page, 'Delivery')).toHaveAttribute('aria-selected', 'true')
    await call('history', { mapId, action: 'undo' })
    await expect(node(page, 'Delivery')).toHaveCount(0)
    await call('history', { mapId, action: 'redo' })
    await expect(node(page, 'Docs')).toBeVisible()
    await call('view', { mapId, outline: true, tool: 'select' })
    await expect(page.getByRole('button', { name: 'Selection tool' })).toHaveAttribute('aria-pressed', 'true')
    expect(await call('run_command', { mapId, command: 'mindroot.sync:sync' }, true)).toContain('Unsupported')
    await call('run_command', { mapId, command: 'theme-ocean' })
    expect(await call('read_map', {mapId})).toMatchObject({themeId:'ocean'})
    expect(await call('export', { mapId, format: 'md' })).toContain('Delivery')
    expect(await call('export', { mapId, format: 'png' })).toMatchObject({type:'image',data:expect.stringMatching(/^iVBOR/)})
    await call('open_map', { mapId: initial.map.id })
    await expect(node(page, 'Root')).toBeVisible()
    expect(await call('read_map', { mapId, nodeId: result.created.item })).toMatchObject({ total: 2 })
    await call('manage_map', { mapId, action: 'trash', confirmTitle: 'Agent demo' })
    expect(await call('list_maps', { trashed: true })).toMatchObject({ total: 1 })
    await call('manage_map', { mapId, action: 'restore' })
    expect(await call('list_maps')).toMatchObject({ total: 2 })
  } finally { await client.close() }
})

test('MCP keeps the range anchor across focus, protects drafts and reuses maps safely', async ({ page }) => {
  await newMap(page, '# Root\n- A\n  - A1\n  - A2\n- B\n- C')
  const { client, pair, call } = await start()
  try {
    await pair(page, true)
    const data = await call('read_map') as { map: { id: string }; nodes: { id: string }[] }
    const mapId = data.map.id
    const [, a, a1, a2, b] = data.nodes.map(n => n.id)
    expect(await call('read_map', { offset: 1, limit: 2 })).toMatchObject({
      total: 6, nextOffset: 3, nodes: [{ id: a }, { id: a1 }],
    })
    await call('view', { mapId, focus: a })
    await call('select', { mapId, ids: [a1] })
    await call('select', { mapId, mode: 'range', ids: [a2] })
    expect(await call('select', { mapId, mode: 'range', ids: [b] })).toMatchObject({
      selection: [a1, a2, b], view: { focus: null },
    })
    await call('select', { mapId, mode: 'toggle', ids: [a2] })
    expect(await call('read_map', { selectionOnly: true })).toMatchObject({ nodes: [{ id: a1 }, { id: b }] })
    await page.locator('.map-title').focus()
    await page.locator('.map-title').fill('Uncommitted title')
    expect(await call('edit', { mapId, operations: [{ op: 'remove', id: a }] }, true)).toMatch(/text edit/i)
    await expect(page.locator('.map-title')).toHaveValue('Uncommitted title')
    await page.locator('.map-title').press('Escape')
    await call('edit', { mapId, operations: [{ op: 'appendMarkdown', parentId: b, markdown: '- [ ] Follow up' }] })
    expect(await call('tasks')).toMatchObject({ total: 1 })
    await call('view', { mapId, presentation: 'branch' })
    expect(await call('view', { mapId, presentation: 'next' })).toMatchObject({ view: { presentation: { step: 1 } } })
    await call('view', { mapId, presentation: 'stop' })
    const saved = await call('save_template', { mapId, name: 'Review' }) as {templateId:string}
    expect(await call('list_templates')).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: saved.templateId })]) })
    const copy = await call('create_map', { templateId: saved.templateId, title: 'Next week', open: false }) as {mapId:string}
    expect(await call('read_map', { mapId: copy.mapId })).toMatchObject({ total: 7, map: { title: 'Next week' } })
    const src = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 24
      canvas.height = 18
      canvas.getContext('2d')!.fillRect(0, 0, 24, 18)
      return canvas.toDataURL()
    })
    const image = { src, w: 24, h: 18 }
    expect(await call('set_image', { mapId, nodeId: a, image: { ...image, w: 23 } }, true)).toMatch(/dimensions/)
    expect(await call('set_image', { mapId, nodeId: a, image })).toMatchObject({ changed: true })
    expect(await call('get_image', { mapId, nodeId: a })).toMatchObject({ type: 'image', data: src.split(',')[1] })
    const json = await call('export', { format: 'json' }) as string
    const imported = await call('import', { format: 'json', content: json, open: false }) as {mapId:string}
    expect(await call('read_map', { mapId: imported.mapId })).toMatchObject({ total: 7 })
    expect(await call('set_image', { mapId, nodeId: a, image: null })).toMatchObject({ changed: true })
    expect(await call('get_image', { mapId, nodeId: a }, true)).toMatch(/No embedded image/)
    const invalid = JSON.parse(json)
    invalid.nodes[a].image = { asset: 'unrelated.png', w: 30, h: 30 }
    await call('import', { format: 'json', content: JSON.stringify(invalid) }, true)
    expect(await call('list_maps')).toMatchObject({ total: 3 })
  } finally { await client.close() }
})
