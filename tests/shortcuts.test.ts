import { afterEach, describe, expect, it } from 'vitest'
import { bindShortcut, matchShortcut, resetShortcuts, shortcutHint, useShortcuts } from '../src/state/shortcuts'
import { buildCommands, shortcutCommands } from '../src/ui/commands'

const match = (key: string, init: KeyboardEventInit = {}) =>
  matchShortcut(new KeyboardEvent('keydown', { key, ...init }))

afterEach(resetShortcuts)

describe('editor key bindings', () => {
  it('matches exact modifiers, keyboard aliases and both platform modifiers', () => {
    expect(match('Tab')).toBe('child')
    expect(match('Tab', { shiftKey: true })).toBeUndefined()
    expect(match('Enter', { shiftKey: true })).toBe('sibling-before')
    expect(match('?', { shiftKey: true })).toBe('help')
    expect(match('Backspace')).toBe('del')
    expect(match('z', { metaKey: true })).toBe('undo')
    expect(match('Z', { ctrlKey: true, shiftKey: true })).toBe('redo')
    expect(match('y', { ctrlKey: true })).toBe('redo')
    expect(match('+', { metaKey: true, shiftKey: true })).toBe('zin')
    expect(match('ArrowRight', { altKey: true })).toBe('indent')
    expect(match('Enter', { isComposing: true })).toBeUndefined()
    expect(shortcutCommands().every((c) => c.hint)).toBe(true)
  })

  it('adopts the new defaults without discarding independent custom bindings', () => {
    localStorage.setItem('mr.shortcuts', JSON.stringify({
      edit: 'Space', collapse: 'Mod+Enter', outline: 'Mod+B', inspector: 'Mod+Alt+B', del: 'F7', dup: 'Mod+P',
    }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'mr.shortcuts' }))
    expect(useShortcuts.getState()).toEqual({ del: 'F7' })
    expect(match(' ')).toBe('edit')
    expect(match('Enter', { metaKey: true })).toBe('collapse')
    expect(match('b', { metaKey: true })).toBe('outline')
    expect(match('∫', { code: 'KeyB', altKey: true, metaKey: true })).toBe('inspector')
    expect(match('k', { metaKey: true })).toBe('link')
    expect(match('p', { metaKey: true })).toBe('palette')
    expect(match('C', { metaKey: true, shiftKey: true })).toBe('copy-image')
  })

  it('releases old keys including aliases, updates hints and persists only changes', () => {
    expect(bindShortcut('del', 'Alt+J')).toBeUndefined()
    expect(match('Delete')).toBeUndefined()
    expect(match('Backspace')).toBeUndefined()
    expect(match('∆', { code: 'KeyJ', altKey: true })).toBe('del')
    expect(buildCommands().find((c) => c.id === 'del')?.hint).toBe(shortcutHint('del'))
    expect(JSON.parse(localStorage.getItem('mr.shortcuts')!)).toEqual({ del: 'Alt+J' })
    expect(bindShortcut('del')).toBeUndefined()
    expect(match('Backspace')).toBe('del')
    expect(localStorage.getItem('mr.shortcuts')).toBeNull()
  })

  it('reads updates from another window and rejects corrupted or conflicting storage', () => {
    const update = (data: string) => {
      localStorage.setItem('mr.shortcuts', data)
      window.dispatchEvent(new StorageEvent('storage', { key: 'mr.shortcuts', newValue: data }))
    }
    update('{"sibling":"F8","invalid":"Enter"}')
    expect(match('F8')).toBe('sibling')
    expect(match('Enter')).toBeUndefined()
    update('{"sibling":"Tab"}')
    expect(match('Tab')).toBe('child')
    expect(match('Enter')).toBe('sibling')
    update('{')
    expect(useShortcuts.getState()).toEqual({})
  })

  it('keeps existing shortcuts on conflicts, including aliases and resets', () => {
    expect(bindShortcut('dup', 'Mod+Y')).toBe('redo')
    for (const key of ['Mod+,', 'Mod+X', 'Shift+ArrowUp', 'Escape', 'Alt', 'Mod+Control']) {
      expect(bindShortcut('dup', key)).toBe('reserved')
    }
    expect(useShortcuts.getState()).toEqual({})
    bindShortcut('del', 'F7')
    bindShortcut('dup', 'Backspace')
    expect(bindShortcut('del')).toBe('dup')
    expect(match('F7')).toBe('del')
    expect(match('Backspace')).toBe('dup')
    resetShortcuts()
    expect(match('Backspace')).toBe('del')
    expect(match('d', { ctrlKey: true })).toBe('dup')
  })
})
