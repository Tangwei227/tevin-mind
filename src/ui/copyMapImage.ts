import { t } from '../i18n'
import { buildPng, type ExportOptions } from '../io/exporters'
import { useDoc } from '../state/doc'
import { toast, useUi } from '../state/ui'

/** Use the same full-map PNG as file export, regardless of zoom, selection or focus mode. */
export async function copyMapImage(options?: ExportOptions): Promise<boolean> {
  const { doc } = useDoc.getState()
  if (!doc) return false
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    toast(t('Image copying is unavailable here. Export a PNG file instead.', '当前环境不支持复制图片，请导出 PNG 文件。'), 'error')
    return false
  }

  const settings = options ?? { dark: useUi.getState().dark, transparent: false, scale: 2 }
  // WebKit requires write() within the original click/keydown. Defer rendering
  // until the clipboard has been given a promise for the PNG.
  const png = Promise.resolve().then(() => buildPng(doc, settings)).then(({ blob }) => blob)
  // A denied write can reject before the browser reads the image promise.
  void png.catch(() => {})
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    toast(t('Map copied as PNG', '导图已复制为 PNG 图片'), 'success')
    return true
  } catch (error) {
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    toast(denied
      ? t('Allow clipboard access to copy the image.', '请允许访问剪贴板后再复制图片。')
      : t('Could not copy the image. Try exporting a PNG file.', '无法复制图片，请尝试导出 PNG 文件。'), 'error')
    return false
  }
}
