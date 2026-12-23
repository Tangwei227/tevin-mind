import { afterEach, expect, it, vi } from 'vitest'
import { getLanguage, setLanguage, t } from '../src/i18n'
import { builtinTemplates } from '../src/core/templates.zh'
import { docFromTemplate } from '../src/core/templates'

afterEach(() => {
  vi.restoreAllMocks()
  setLanguage('en')
  localStorage.removeItem('mr.language')
})

it('applies preferences from other windows and ignores unsupported languages', () => {
  const changeElsewhere = (language: string) => {
    localStorage.setItem('mr.language', language)
    window.dispatchEvent(new StorageEvent('storage', { key: 'mr.language', newValue: language }))
  }
  changeElsewhere('zh')
  expect(t('Settings', '设置')).toBe('设置')
  expect(document.documentElement.lang).toBe('zh-CN')
  changeElsewhere('invalid')
  expect(getLanguage()).toBe('en')
  expect(document.documentElement.lang).toBe('en')
})

it('applies the current language even if preference storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  setLanguage('zh')
  expect(t('Settings', '设置')).toBe('设置')
  expect(getLanguage()).toBe('zh')
})

it('preserves each built-in template’s structure in both languages', () => {
  const shape = (language: 'zh' | 'en') => builtinTemplates(language).map((template) => {
    const doc = docFromTemplate(template)
    const nodes = Object.values(doc.nodes).map((n) => [n.children.length, n.checklist?.length])
    return { id: template.id, layout: doc.layout, themeId: doc.themeId, nodes }
  })
  expect(shape('zh')).toEqual(shape('en'))
  expect(docFromTemplate(builtinTemplates('zh')[0]).meta.title).toBe('中心主题')
  expect(docFromTemplate(builtinTemplates('en')[0]).meta.title).toBe('Central idea')
})
