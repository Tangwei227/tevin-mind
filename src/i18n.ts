import { create } from 'zustand'

export type Language = 'en' | 'zh'
const key = 'mr.language'

function readLanguage(): Language {
  try {
    return localStorage.getItem(key) === 'zh' ? 'zh' : 'en'
  } catch {
    return 'en'
  }
}

export const useLanguage = create<Language>(() => readLanguage())
export const getLanguage = useLanguage.getState

export function setLanguage(language: Language) {
  try {
    localStorage.setItem(key, language)
  } catch {
    /* In private browsing the preference may only last for this session. */
  }
  useLanguage.setState(language, true)
}

if (typeof window !== 'undefined') {
  const updateDocument = (language: Language) => {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'
  }
  updateDocument(getLanguage())
  useLanguage.subscribe(updateDocument)

  // Keep other tabs and the desktop quick-capture window in sync.
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) useLanguage.setState(readLanguage(), true)
  }
  window.addEventListener('storage', onStorage)
  import.meta.hot?.dispose(() => window.removeEventListener('storage', onStorage))
}

const translators = {
  en: (english: string, _chinese: string) => english,
  zh: (_english: string, chinese: string) => chinese,
}

/** Subscribe to the chosen language when rendering user interface text. */
export function useT() {
  return translators[useLanguage()]
}

/** For actions outside React, read the preference at the moment the action runs. */
export function t(english: string, chinese: string) {
  return translators[getLanguage()](english, chinese)
}
