import { t } from '../i18n'

// Theme and font IDs overlap (e.g. "mono"). Keep display names separate from
// the identifiers saved in a map, and pass through unfamiliar names.
const zh: Record<string, string> = {
  Mint: '薄荷',
  Ocean: '海洋',
  Sunset: '日落',
  Forest: '森林',
  Grape: '葡萄',
  Minimal: '简约',
  Mono: '单色',
  Custom: '自定义',
  'Inter (default)': 'Inter（默认）',
  'Vazirmatn (Persian first)': 'Vazirmatn（优先使用波斯文字体）',
  Serif: '衬线体',
  Monospace: '等宽字体',
}

export function mapLabel({ name }: { name: string }): string {
  return t(name, zh[name] ?? name)
}
