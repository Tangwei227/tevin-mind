import { expect, test } from '@playwright/test'
import { node, openApp } from './helpers'

test('General switches language immediately, survives a reload and preserves map content', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: '简体中文' }).click()
  await expect(dialog).toHaveAccessibleName('设置')
  await expect(dialog.getByRole('button', { name: '自定义快捷键' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(page.getByRole('button', { name: /头脑风暴/ })).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: /周计划/ }).click()
  await expect(node(page, '本周')).toBeVisible()
  await expect(node(page, '周一')).toBeVisible()
  await page.keyboard.press('Control+,')
  await dialog.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('button', { name: 'All maps', exact: true })).toBeVisible()
  await expect(node(page, '周一')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'All maps', exact: true })).toBeVisible()
  await expect(node(page, '本周')).toBeVisible()
})
