import { uid } from '../../core/ids'
import type { MapDoc } from '../../core/types'
import { getLanguage, setLanguage } from '../../i18n'
import type { AssetIO } from '../../io/assets'
import { MAX_ATTACHMENT } from '../../io/attachments'
import { assetIO, prepareForSave, store, templateStore, type MapStore, type TemplateStore } from '../../io/storage'
import { markSaved, replaceDoc, useDoc } from '../../state/doc'
import { refreshLibrary } from '../../state/library'
import { refreshTemplates } from '../../state/templates'
import { applyTheme, ui, useUi } from '../../state/ui'
import { archive } from './history'
import { CHUNK, decode, digest, encode, inspect, itemKey, materialize, receiveAsset, requestSchema, serialize, type Item, type Preferences } from './protocol'

export interface Library {
  id(): string
  maps: MapStore
  templates: TemplateStore
  assets: AssetIO
  preferences(): Preferences
  apply(prefs: Preferences): void
  archive(text: string, conflict: boolean): Promise<void>
  busy(item: Item): boolean
  changed(item: Item, doc: MapDoc): void
  removed(item: Item): void
  open(item: Item): boolean
}

// A first pairing may bring hundreds of maps into the same dashboard.
let refreshMaps: ReturnType<typeof setTimeout> | undefined
let refreshPresets: ReturnType<typeof setTimeout> | undefined
function scheduleRefresh(item: Item) {
  if (item.kind === 'map') {
    refreshMaps ??= setTimeout(() => { refreshMaps = undefined; void refreshLibrary() }, 100)
  } else {
    refreshPresets ??= setTimeout(() => { refreshPresets = undefined; void refreshTemplates() }, 100)
  }
}

export const library: Library = {
  id() {
    const key = 'mr.localLibraryId'
    const saved = localStorage.getItem(key)
    if (saved) return saved
    const id = uid(20)
    localStorage.setItem(key, id)
    return id
  },
  maps: store, templates: templateStore, assets: assetIO, archive,
  preferences() {
    const { themeMode, canvasTool } = useUi.getState()
    return { language: getLanguage(), theme: themeMode, tool: canvasTool }
  },
  apply({ language, theme, tool }) {
    if (getLanguage() !== language) setLanguage(language)
    if (useUi.getState().themeMode !== theme) applyTheme(theme)
    if (useUi.getState().canvasTool !== tool) ui.setCanvasTool(tool)
  },
  busy(item) {
    const s = useDoc.getState()
    if (item.kind !== 'map' || s.doc?.meta.id !== item.id) return false
    return !!s.editingId || !['idle', 'saved'].includes(s.saveState)
      || !!document.activeElement?.matches('input[data-row], textarea, .map-title, .canvas input, .inspector-panel input, [contenteditable=true]')
  },
  open(item) { return item.kind === 'map' && useDoc.getState().doc?.meta.id === item.id },
  removed: scheduleRefresh,
  changed(item, doc) {
    if (library.open(item) && !library.busy(item)) {
      replaceDoc(doc, false)
      markSaved(doc)
    }
    scheduleRefresh(item)
  },
}

export async function inventory(lib: Library) {
  const [maps, templates] = await Promise.all([lib.maps.list(), lib.templates.list()])
  return [
    ...maps.map(m => ({ kind: 'map' as const, id: m.id, stamp: JSON.stringify([m.updatedAt, m.trashedAt, m.title, m.tags, m.starred, m.nodeCount]) })),
    ...templates.map(({ id, doc }) => ({ kind: 'template' as const, id, stamp: String(doc.meta.updatedAt) })),
  ]
}

export async function readText(lib: Library, item: Item) {
  const doc = item.kind === 'map'
    ? await lib.maps.load(item.id)
    : (await lib.templates.list()).find(t => t.id === item.id)?.doc
  return doc ? serialize(doc, lib.assets) : null
}

// A compare-and-swap on the exact version read, never just its modification time.
// A user can begin typing or another client can write while media are arriving.
export async function install(lib: Library, item: Item, expected: string | null, text: string, conflict: boolean, active: () => boolean) {
  if (!active() || lib.busy(item)) return false
  const doc = await materialize(text, item, lib.assets)
  const previous = await readText(lib, item)
  if ((previous && await digest(previous)) !== expected || !active() || lib.busy(item)) return false
  if (previous === text) return true
  if (previous) await lib.archive(previous, conflict)
  if (!active() || await readText(lib, item) !== previous || !active() || lib.busy(item)) return false
  if (item.kind === 'map') await lib.maps.save(prepareForSave(doc))
  else await lib.templates.save(item.id, doc)
  lib.changed(item, doc)
  // Never clear a draft that began while awaiting the local write.
  if (lib.busy(item)) {
    await lib.archive(text, true)
    return false
  }
  return true
}

// Shared by all paired clients. One mutation at a time, with a bounded staging
// area for an interrupted attachment upload. No remote hard-delete operation.
export function createLibraryHandler(lib: Library) {
  let pending = Promise.resolve()
  const uploads = new Map<string, { parts: Uint8Array[]; offset: number; at: number }>()
  let download: { key: string; data: Uint8Array; at: number } | undefined
  async function handle(input: unknown, active: () => boolean) {
    if (!active()) throw new Error('Disconnected')
    const req = requestSchema.parse(input)
    switch (req.op) {
      case 'list': return { library: lib.id(), prefs: lib.preferences(), items: await inventory(lib) }
      case 'prefs': {
        if (JSON.stringify(lib.preferences()) !== JSON.stringify(req.before)) return false
        lib.apply(req.next)
        return true
      }
      case 'read': return readText(lib, req.item)
      case 'write': return install(lib, req.item, req.expected, req.text, req.conflict, active)
      case 'has': return lib.assets.exists(req.asset)
      case 'download': {
        const key = itemKey(req.item) + ':' + req.asset
        if (!download || download.key !== key || req.index === 0 || Date.now() - download.at > 30_000) {
          const current = await readText(lib, req.item)
          if (!current || !inspect(current, req.item).names.has(req.asset)) throw new Error('Not a library attachment')
          download = { key, data: await lib.assets.load(req.asset), at: Date.now() }
        }
        const { data } = download
        const start = req.index * CHUNK
        if (start >= data.length || data.length > MAX_ATTACHMENT) throw new Error('Invalid asset range')
        const last = start + CHUNK >= data.length
        if (last) download = undefined
        return { data: encode(data.subarray(start, start + CHUNK)), last }
      }
      case 'upload': {
        const now = Date.now()
        for (const [key, upload] of uploads) if (now - upload.at > 60_000) uploads.delete(key)
        const bytes = decode(req.data)
        if (bytes.length > CHUNK || (!req.last && bytes.length !== CHUNK)) throw new Error('Invalid chunk size')
        if (req.index === 0 && req.last) {
          await receiveAsset(req.asset, bytes, lib.assets, active)
          return true
        }
        if (req.index === 0 && (uploads.size < 2 || uploads.has(req.asset))) uploads.set(req.asset, { parts: [], offset: 0, at: now })
        const entry = uploads.get(req.asset)
        if (!entry || req.index * CHUNK !== entry.offset || entry.offset + bytes.length > MAX_ATTACHMENT) throw new Error('Invalid upload offset')
        entry.parts.push(bytes)
        entry.offset += bytes.length
        entry.at = now
        if (req.last) {
          uploads.delete(req.asset)
          const data = new Uint8Array(entry.offset)
          entry.parts.forEach((part, i) => data.set(part, i * CHUNK))
          await receiveAsset(req.asset, data, lib.assets, active)
        }
        return true
      }
    }
  }
  return (input: unknown, active = () => true): Promise<unknown> => {
    const result = pending.then(() => handle(input, active))
    pending = result.then(() => {}, () => {})
    return result
  }
}
