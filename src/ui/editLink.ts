import { t } from '../i18n'
import { commit, primary, useDoc } from '../state/doc'
import { askPrompt, toast } from '../state/ui'

/** Edit the URL of one idea, independently of cross-links between map nodes. */
export async function editLink(id = primary()) {
  const doc = useDoc.getState().doc
  if (!id || !doc?.nodes[id]) {
    toast(t('Select an idea first', '请先选择一个节点'))
    return
  }
  const initial = doc.nodes[id].link
  const value = await askPrompt({
    title: initial ? t('Edit link', '编辑链接') : t('Add link', '添加链接'),
    body: initial ? t('Clear the field to remove the link.', '清空地址并保存即可移除链接。') : t('Enter a web or mailto address.', '输入网址或 mailto 邮件链接。'),
    initial,
    allowEmpty: !!initial,
    placeholder: 'https://example.com',
    confirmLabel: t('Save', '保存'),
    submit: async (text) => {
      if (!text || normalizeLink(text)) return
      return t('Enter a valid HTTP, HTTPS or mailto link.', '请输入有效的 HTTP、HTTPS 或 mailto 链接。')
    },
  })
  if (value === null) return
  const current = useDoc.getState().doc
  if (current?.meta.id !== doc.meta.id || !current.nodes[id]) return
  const url = normalizeLink(value)
  commit(d => {
    if (url) d.nodes[id].link = url
    else delete d.nodes[id].link
  })
}

function normalizeLink(text: string) {
  if (!text) return
  const url = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text
  try {
    const parsed = new URL(url)
    if (/^https?:\/\//i.test(url) && parsed.hostname) return url
    if (parsed.protocol === 'mailto:' && parsed.pathname.includes('@')) return url
  } catch { /* invalid address */ }
}
