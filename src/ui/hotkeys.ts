import { useEffect } from 'react'
import { navigate } from '../core/layout'
import { inTextField, handleCopy, handlePaste } from '../state/clipboard'
import { activeFocus, exitFocus, primary, select, setConnectFrom, useDoc } from '../state/doc'
import { usePresent } from '../state/present'
import { clearSearch } from '../state/search'
import { matchShortcut } from '../state/shortcuts'
import { ui, useUi } from '../state/ui'
import { revealBox } from '../state/view'
import { fitCurrent, shortcutCommands } from './commands'

/** Global keyboard shortcuts while a map is open. Text fields keep their native behaviour. */
export function useEditorHotkeys() {
  useEffect(() => {
    const actions = new Map(shortcutCommands().map(({ id, run }) => [id, run]))
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      const ds = useDoc.getState()
      if (!ds.doc || usePresent.getState().active || document.querySelector('[aria-modal="true"]')) return

      const action = matchShortcut(e)
      const el = e.target as HTMLElement
      const mod = e.metaKey || e.ctrlKey
      if (inTextField(el) || el.tagName === 'SELECT') {
        // Keep plain keys and native text editing in the field.
        if (!mod || !['palette', 'search', 'copy-image'].includes(action ?? '')) return
      }
      // Keep basic keyboard activation and focus traversal available on controls.
      // Modifier-clicking rows moves focus to the outline tree, away from its text inputs.
      const onMap = el === document.body || !!el.closest?.('.canvas') || el.matches?.('.outline-panel [role="tree"]')
      if (!onMap && !mod && ['Tab', 'Enter', ' ', 'Delete', 'Backspace'].includes(e.key)) return
      if (action) {
        e.preventDefault()
        if (e.repeat && (action === 'collapse' || action === 'copy-image')) return
        actions.get(action)?.()
        return
      }

      if (mod || e.altKey) return
      switch (e.key) {
        case 'Escape':
          if (ds.connectFrom) setConnectFrom(null)
          else if (useUi.getState().searchOpen) { ui.setSearch(false); clearSearch() }
          else if (activeFocus(ds)) { exitFocus(); setTimeout(fitCurrent, 30) }
          else select([])
          return
        case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
          e.preventDefault()
          const dir = e.key.slice(5).toLowerCase() as 'left' | 'right' | 'up' | 'down'
          const next = navigate(ds.layout!, primary(ds) ?? ds.doc.root, dir)
          if (next) {
            select(e.shiftKey ? [...ds.selection.filter((x) => x !== next), next] : [next])
            const b = useDoc.getState().layout!.boxes[next]
            if (b) revealBox(b)
          }
          return
        }
      }
    }
    window.addEventListener('keydown', onKey)
    const onCopy = (e: ClipboardEvent) => handleCopy(e)
    const onCut = (e: ClipboardEvent) => handleCopy(e, true)
    const onPaste = (e: ClipboardEvent) => void handlePaste(e)
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCut)
    document.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCut)
      document.removeEventListener('paste', onPaste)
    }
  }, [])
}
