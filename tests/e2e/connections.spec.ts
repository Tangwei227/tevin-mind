import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { openApp } from './helpers'

// Only simulate native IPC for the settings controls. The Rust tests exercise the
// actual listener and client files, without modifying a developer's configuration.
test('native controls require consent, restore access preferences and revoke devices', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { mcp: false, web: false, port: 37659, devices: [] as { id: string; name: string; lastSeen: number; origin: string }[] }
    const configured: string[] = []
    Object.assign(window, { __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1, unregisterCallback: () => {},
      invoke: async (cmd: string, args: Record<string, string | boolean>) => {
        if (cmd === 'plugin_settings_get') return localStorage.getItem('qa-' + args.id)
        if (cmd === 'plugin_settings_set') return localStorage.setItem('qa-' + args.id, String(args.json))
        if (cmd === 'list_maps' || cmd === 'template_list' || cmd === 'plugins_list') return []
        if (cmd === 'hub_start') {
          state.mcp = args.mcp === true
          state.web = args.web === true
          if (state.web) state.devices = [{ id: 'test', name: 'Test browser', origin: 'http://127.0.0.1:37659', lastSeen: Date.now() }]
          return structuredClone(state)
        }
        if (cmd === 'hub_status') return structuredClone(state)
        if (cmd === 'hub_revoke') state.devices = state.devices.filter(d => d.id !== args.id)
        if (cmd === 'hub_pair_code') return '12345678'
        if (cmd === 'configure_client') {
          configured.push(String(args.client))
          localStorage.setItem('qa-client', configured.join(','))
          return 'temporary client config'
        }
        if (cmd === 'plugin:app|version') return '0.0.0'
        return null
      },
    } })
  })
  await openApp(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const toggle = (name: string) => page.getByRole('switch', { name, exact: true })
  await button('Settings').click()
  await button('Agents & connections').click()
  await expect(page.getByText('Running', { exact: true })).toBeVisible()
  await expect(toggle('Read the current map')).not.toBeChecked()
  await expect(toggle('Edit maps')).toBeDisabled()
  await button('Configure Codex').click()
  await button('Cancel').click()
  expect(await page.evaluate(() => localStorage.getItem('qa-client'))).toBeNull()
  await button('Configure Codex').click()
  await button('Allow and configure').click()
  await expect(toggle('Read the current map')).toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('qa-client'))).toBe('codex')
  await toggle('Edit maps').click()
  await expect(toggle('Edit maps')).toBeChecked()
  await toggle('Web sync').click()
  await expect(toggle('Web sync')).toBeChecked()
  await expect(page.getByText('Test browser')).toBeVisible()
  await button('Get pairing code').click()
  await expect(page.getByText('12345678')).toBeVisible()
  await button('Revoke').click()
  await expect(page.getByText('Test browser')).toHaveCount(0)
  await button('Stop').click()
  await expect(button('Start')).toBeVisible()
  await page.reload()
  await button('Settings').click()
  await button('简体中文').click()
  await button('智能体与连接').click()
  await expect(toggle('允许编辑导图')).toBeChecked()
  await expect(page.getByText('运行中', { exact: true })).toBeVisible()
  await expect(toggle('允许访问整个导图库')).not.toBeChecked()
  await expect(page.getByText('Test browser')).toBeVisible()
  mkdirSync('tests/e2e/__shots__', { recursive: true })
  await page.setViewportSize({ width: 1200, height: 980 })
  await page.screenshot({ path: 'tests/e2e/__shots__/tevin-connections.png' })
  await toggle('允许读取当前导图').click()
  await expect(toggle('允许编辑导图')).not.toBeChecked()
})

test('Web waits for explicit pairing, removes the code from the URL and handles revocation', async ({ page }) => {
  let paired = 0
  let requests = 0
  let revoked = false
  await page.route('http://127.0.0.1:37659/**', async route => {
    const req = route.request()
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin }
    if (req.url().endsWith('/pair')) {
      expect(req.postDataJSON().code).toBe('01234567')
      paired++
      return route.fulfill({ json: { token: 'browser-test-token' }, headers })
    }
    expect(req.headers().authorization).toBe('Bearer browser-test-token')
    requests++
    if (revoked) return route.fulfill({ status: 401, json: { error: 'Revoked' }, headers })
    return route.fulfill({ json: { library: 'test', items: [], prefs: { language: 'en', theme: 'system', tool: 'pan' } }, headers })
  })
  await page.goto('/#/pair/01234567')
  await expect(page.getByLabel('Desktop pairing code')).toHaveValue('01234567')
  expect(page.url()).not.toContain('01234567')
  expect(paired).toBe(0)
  await page.getByRole('button', { name: 'Pair and merge' }).click()
  await expect.poll(() => requests).toBeGreaterThan(0)
  await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible()
  await page.reload()
  await expect.poll(() => requests).toBeGreaterThan(1)
  expect(paired).toBe(1)
  revoked = true
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Agents & connections', exact: true }).click()
  await expect(page.getByText('Access revoked', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pair and merge' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('mr.desktopDevice.v1'))).toBeNull()
})
