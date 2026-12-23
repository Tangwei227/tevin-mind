import { expect, test, type Page } from '@playwright/test'
import { newMap, node } from './helpers'

// Inspect real ClipboardItems and PNGs in the browser without replacing the user's clipboard.
async function watchImageWrites(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'write', {
      value: async ([item]: ClipboardItem[]) => {
        const active = navigator.userActivation.isActive
        const blob = await item.getType('image/png')
        const image = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        const alpha = ctx.getImageData(10, 10, 1, 1).data[3]
        const { width, height } = image
        image.close()
        document.documentElement.dataset.png = JSON.stringify({ type: blob.type, width, height, alpha, active })
      },
    })
  })
}

test('the image shortcut copies the whole map directly and the PNG dialog respects export options', async ({ page }) => {
  await watchImageWrites(page)
  await newMap(page, '# Plan\n- One\n  - Two\n- Three')
  await node(page, 'One').click()
  await page.keyboard.press('Meta+Shift+c')
  await expect(page.getByText('Map copied as PNG')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const png = async () => page.evaluate(() => JSON.parse(document.documentElement.dataset.png!))
  const first = await png()
  expect(first).toMatchObject({ type: 'image/png', alpha: 255, active: true })

  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Export' })
  await dialog.getByRole('button', { name: '1×' }).click()
  await dialog.getByRole('checkbox', { name: 'Transparent background' }).check()
  const copy = dialog.getByRole('button', { name: 'Copy image to clipboard' })
  await expect(copy).toHaveAttribute('title', /C\)$/)
  await page.keyboard.press('Control+Shift+c')
  await expect(dialog).toBeHidden()
  expect(await png()).toEqual({ ...first, width: first.width / 2, height: first.height / 2, alpha: 0 })
})

test('clipboard permission errors leave PNG export available', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'write', {
      value: async () => { throw new DOMException('Denied', 'NotAllowedError') },
    })
  })
  await newMap(page)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByRole('button', { name: 'Copy image to clipboard' }).click()
  await expect(page.getByText('Allow clipboard access to copy the image.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export .png' })).toBeEnabled()
})
