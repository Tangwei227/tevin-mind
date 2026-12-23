import { t } from '../i18n'
import { useEffect } from 'react'
import { isMac, isTauri } from '../io/env'
import { keepHubRunning } from '../plugins/builtin/agent/desktop'
import { builtinPlugins } from '../plugins/builtin'
import { discoverPlugins, importFromBlob, tauriPluginFiles } from '../plugins/external'
import { emitAndWait, startPlugins } from '../plugins/host'
import type { Plugin } from '../plugins/types'
import { flushSave, startAutosave } from '../state/persist'
import { applyTheme, parseRoute, toast, ui, useUi } from '../state/ui'
import { Dashboard } from './Dashboard'
import { TasksView } from './TasksView'
import { Editor } from './Editor'
import { ConfirmDialog, HelpDialog, PromptDialog, Toasts } from './Overlays'
import { DownloadDialog } from './DownloadDialog'
import { SettingsDialog } from './SettingsDialog'
import { Capture } from './Capture'
import { autoCheckEnabled, updater, useUpdater } from '../io/updater'
import { registerCaptureShortcut } from '../io/captureShortcut'
import { appendToInbox, getShortcut } from '../state/capture'

let started = false

/** The capture window only shows its own small page: no plugins, no autosave, no second Git sync. */
const isCaptureWindow = () => typeof location !== 'undefined' && location.hash.startsWith('#/capture')

async function boot() {
  if (isCaptureWindow()) return
  startAutosave()
  const list: { plugin: Plugin; builtin: boolean; error?: string }[] = builtinPlugins.map((plugin) => ({ plugin, builtin: true }))
  if (isTauri) {
    const external = await discoverPlugins(await tauriPluginFiles(), importFromBlob, new Set(builtinPlugins.map((p) => p.manifest.id)))
    list.push(...external)
  }
  await startPlugins(list)
  if (isTauri) {
    await installCloseHandler()
    await installCapture()
  }
}

/** The main window does the writing for the capture window, and owns the global shortcut. */
async function installCapture() {
  const { listen } = await import('@tauri-apps/api/event')
  await listen<{ text: string }>('capture:add', (e) => {
    appendToInbox(e.payload.text)
      .then(() => toast(t('Added to your Inbox', '已添加到收件箱'), 'success'))
      .catch((err) => toast(t('Could not add to the Inbox: ', '无法添加到收件箱：') + (err instanceof Error ? err.message : err), 'error'))
  })
  await registerCaptureShortcut(getShortcut())
  installUpdateCheck()
}

/** A quiet check a few seconds after start. If there is an update, a message offers the details. Errors stay silent. */
function installUpdateCheck() {
  if (!autoCheckEnabled()) return
  setTimeout(() => {
    void updater.check().then(() => {
      const s = useUpdater.getState().state
      if (s.kind === 'available') toast(t(`Mindroot ${s.version} is available`, `Mindroot ${s.version} 可供更新`), 'info', { label: t('See details', '查看详情'), run: () => ui.setSettings(true, 'general') }, 12_000)
    })
  }, 8000)
}

/** On close: save, let plugins finish (the Git sync pushes), then really quit. */
async function installCloseHandler() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  const win = getCurrentWindow()
  let closing = false
  await win.onCloseRequested(async (e) => {
    e.preventDefault()
    if (closing) return
    closing = true
    if (keepHubRunning()) {
      try {
        await flushSave()
        if (isMac) await win.hide()
        else await win.minimize()
      } finally {
        closing = false
      }
      return
    }
    try {
      await flushSave()
      await emitAndWait('app:before-quit', undefined, 10_000)
    } finally {
      // the hidden capture window would keep the app alive
      try {
        const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow')
        await (await WebviewWindow.getByLabel('capture'))?.destroy()
      } catch {
        /* already gone */
      }
      await win.destroy()
    }
  })
}

export function App() {
  const route = useUi((s) => s.route)

  useEffect(() => {
    if (!started) {
      started = true
      void boot().catch((e) => console.error('startup failed', e))
    }
    const onPop = () => useUi.setState({ route: parseRoute(location.hash) })
    addEventListener('popstate', onPop)
    addEventListener('hashchange', onPop)
    // follow the OS appearance while in "system" mode
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onScheme = () => {
      if (useUi.getState().themeMode === 'system') applyTheme('system')
    }
    mq.addEventListener('change', onScheme)
    // never let a dropped file navigate the webview away from the app
    const stop = (e: DragEvent) => e.preventDefault()
    addEventListener('dragover', stop)
    addEventListener('drop', stop)
    const onKey = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.isComposing && !useUi.getState().helpOpen && (e.metaKey || e.ctrlKey) && e.key === ',' && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        ui.setSettings(!useUi.getState().settingsOpen, 'general')
      }
    }
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('popstate', onPop)
      removeEventListener('hashchange', onPop)
      mq.removeEventListener('change', onScheme)
      removeEventListener('dragover', stop)
      removeEventListener('drop', stop)
      removeEventListener('keydown', onKey)
    }
  }, [])

  if (route.name === 'capture') return <Capture />
  return (
    <>
      {route.name === 'editor' ? <Editor key={route.id} id={route.id} /> : route.name === 'tasks' ? <TasksView /> : <Dashboard />}
      {route.name === 'editor' && <Toasts />}
      <HelpDialog />
      {!isTauri && <DownloadDialog />}
      <SettingsDialog />
      <PromptDialog />
      <ConfirmDialog />
    </>
  )
}
