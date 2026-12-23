import { create } from 'zustand'
import { isMac, modKey } from '../io/env'

// "Mod" is portable between macOS and Windows/Linux. Extra keys are legacy
// aliases. Rebinding an action releases all of its former keys.
const defaults = {
  child: ['Tab'], sibling: ['Enter'], 'sibling-before': ['Shift+Enter'], edit: ['Space'], link: ['Mod+K'],
  dup: ['Mod+D'], del: ['Delete', 'Backspace'], undo: ['Mod+Z'], redo: ['Mod+Shift+Z', 'Mod+Y'],
  selall: ['Mod+A'], indent: ['Alt+ArrowRight'], outdent: ['Alt+ArrowLeft'],
  up: ['Alt+ArrowUp'], down: ['Alt+ArrowDown'], root: ['Home'],
  present: ['F5'], 'present-branch': ['Shift+F5'], focus: ['Mod+.'], collapse: ['Mod+Enter'],
  fit: ['Mod+0'], zoom100: ['Mod+1'], zin: ['Mod+=', 'Mod+Plus'], zout: ['Mod+-'],
  outline: ['Mod+B'], inspector: ['Mod+Alt+B'], search: ['Mod+F'], export: ['Mod+E'],
  'copy-image': ['Mod+Shift+C'], save: ['Mod+S'], palette: ['Mod+P'], help: ['?', 'Mod+/'],
}
export type ShortcutId = keyof typeof defaults
type Bindings = Partial<Record<ShortcutId, string>>
const ids = Object.keys(defaults) as ShortcutId[]
const storageKey = 'mr.shortcuts'
const fixed = new Set(['Mod+C', 'Mod+X', 'Mod+V', 'Mod+,', 'Shift+Tab'])

type KeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'isComposing' | 'keyCode'>
export function shortcutKey(e: KeyEvent): string | null {
  if (e.isComposing || e.keyCode === 229 || (e.ctrlKey && e.metaKey)) return null
  let key = e.key
  // Option on macOS often produces a special character instead of the key label.
  if (e.altKey && /^Key[A-Z]$/.test(e.code)) key = e.code.slice(3)
  if (key === ' ') key = 'Space'
  if (key === '+') key = 'Plus'
  if (key.length === 1) key = key.toUpperCase()
  // "?" and "+" already include Shift on keyboards that need it.
  const shift = e.shiftKey && key !== '?' && key !== 'Plus'
  return [e.metaKey || e.ctrlKey ? 'Mod' : '', e.altKey ? 'Alt' : '', shift ? 'Shift' : '', key].filter(Boolean).join('+')
}

function canBind(key: string) {
  return /^(?:Mod\+)?(?:Alt\+)?(?:Shift\+)?(?:[^\s+]|F(?:[1-9]|1\d|2[0-4])|Arrow(?:Up|Down|Right|Left)|Enter|Tab|Space|Home|End|PageUp|PageDown|Delete|Backspace|Insert|Plus)$/.test(key)
    && !fixed.has(key) && !/^(?:Shift\+)?Arrow/.test(key)
}

const keyNames: Record<string, string> = {
  Mod: modKey, Alt: isMac ? '⌥' : 'Alt', Shift: isMac ? '⇧' : 'Shift', Plus: '+',
  ArrowLeft: '←', ArrowUp: '↑', ArrowRight: '→', ArrowDown: '↓',
}
export function formatKey(key: string) {
  return key.split('+').map((part) => keyNames[part] ?? part).join(' ')
}

export function keysFor(id: ShortcutId, bindings: Bindings) {
  const custom = bindings[id]
  return custom ? [custom] : defaults[id]
}

function actionFor(key: string, bindings: Bindings) {
  return ids.find((id) => keysFor(id, bindings).includes(key))
}

function load(): Bindings {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    const bindings: Bindings = {}
    for (const id of ids) {
      const key = data[id]
      if (typeof key === 'string' && canBind(key) && key !== defaults[id][0]) bindings[id] = key
    }
    // A newly introduced default can conflict with an older override. Drop
    // just the conflicts, checking again if a restored default frees up an action.
    let changed: boolean
    do {
      changed = false
      const keys = ids.flatMap(id => keysFor(id, bindings))
      for (const id of ids) {
        const key = bindings[id]
        if (key && keys.indexOf(key) !== keys.lastIndexOf(key)) {
          delete bindings[id]
          changed = true
        }
      }
    } while (changed)
    return bindings
  } catch {
    return {}
  }
}

export const useShortcuts = create<Bindings>(() => load())

if (typeof window !== 'undefined') {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) useShortcuts.setState(load(), true)
  }
  window.addEventListener('storage', onStorage)
  import.meta.hot?.dispose(() => window.removeEventListener('storage', onStorage))
}

function save(bindings: Bindings) {
  useShortcuts.setState(bindings, true)
  try {
    if (Object.keys(bindings).length) localStorage.setItem(storageKey, JSON.stringify(bindings))
    else localStorage.removeItem(storageKey)
  } catch { /* Keep this session's preferences if storage is blocked. */ }
}

export function resetShortcuts() {
  save({})
}

/** Returns the conflicting action, or "reserved" for keys owned by other controls. */
export function bindShortcut(id: ShortcutId, key?: string): ShortcutId | 'reserved' | undefined {
  if (key !== undefined && !canBind(key)) return 'reserved'
  const bindings = { ...useShortcuts.getState() }
  if (!key || key === defaults[id][0]) delete bindings[id]
  else bindings[id] = key
  for (const next of keysFor(id, bindings)) {
    const owner = actionFor(next, useShortcuts.getState())
    if (owner && owner !== id) return owner
  }
  save(bindings)
}

export function shortcutHint(id: ShortcutId, bindings = useShortcuts.getState()) {
  return formatKey(keysFor(id, bindings)[0])
}

export function useShortcutHint() {
  const bindings = useShortcuts()
  return (id: ShortcutId) => shortcutHint(id, bindings)
}

export function matchShortcut(e: KeyboardEvent) {
  const key = shortcutKey(e)
  return key ? actionFor(key, useShortcuts.getState()) : undefined
}
