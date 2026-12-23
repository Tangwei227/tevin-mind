import { z } from 'zod'
import { t } from '../../i18n'
import { MAX_ATTACHMENT } from '../../io/attachments'
import { mergeMapTexts } from '../merge'
import { read, write } from './history'
import { createLibraryHandler, install, inventory, library, readText, type Library } from './library'
import { CHUNK, chunk, decode, digest, encode, inspect, itemKey, manifest, receiveAsset, type Item, type Preferences, type Request } from './protocol'

export { listLocalVersions, restoreLocalVersion } from './history'
export const handleLibraryRequest = createLibraryHandler(library)

type Status = 'online' | 'offline' | 'syncing' | 'conflict' | 'error'
type Send = (input: Request) => Promise<unknown>
type Check = () => boolean
const part = z.strictObject({ data: chunk, last: z.boolean() })

async function pullAssets(lib: Library, item: Item, text: string, send: Send, active: Check) {
  for (const asset of inspect(text, item).names) {
    if (await lib.assets.exists(asset)) continue
    const chunks = []
    let length = 0
    for (let index = 0; ; index++) {
      const response = part.parse(await send({ op: 'download', item, asset, index }))
      const bytes = decode(response.data)
      length += bytes.length
      if (length > MAX_ATTACHMENT || bytes.length > CHUNK || (!response.last && bytes.length !== CHUNK)) throw new Error('Invalid attachment size')
      chunks.push(bytes)
      if (response.last) break
    }
    const data = new Uint8Array(length)
    let offset = 0
    for (const bytes of chunks) {
      data.set(bytes, offset)
      offset += bytes.length
    }
    await receiveAsset(asset, data, lib.assets, active)
  }
}

async function pushAssets(lib: Library, item: Item, text: string, send: Send) {
  for (const asset of inspect(text, item).names) {
    if (await send({ op: 'has', asset }) === true) continue
    const bytes = await lib.assets.load(asset)
    if (bytes.length > MAX_ATTACHMENT) throw new Error('Attachment too large')
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      const data = encode(bytes.subarray(offset, offset + CHUNK))
      if (await send({ op: 'upload', asset, index: offset / CHUNK, last: offset + CHUNK >= bytes.length, data }) !== true) throw new Error('Incomplete upload')
    }
  }
}

// Desktop wins at pairing and when both sides changed the same preference.
// All other changes travel in both directions; no plugin settings cross this boundary.
async function syncPreferences(lib: Library, remote: Preferences, key: string, send: Send, active: Check) {
  const base = await read<Preferences>(key)
  const ours = lib.preferences()
  const next = { ...remote }
  if (base) {
    if (base.language === remote.language) next.language = ours.language
    if (base.theme === remote.theme) next.theme = ours.theme
    if (base.tool === remote.tool) next.tool = ours.tool
  }
  if (JSON.stringify(next) !== JSON.stringify(remote) && await send({ op: 'prefs', before: remote, next }) !== true) return
  if (active() && JSON.stringify(lib.preferences()) === JSON.stringify(ours)) {
    lib.apply(next)
    if (JSON.stringify(next) !== JSON.stringify(base)) await write(key, next)
  }
}

// Each side keeps normal, offline-capable maps. Only the last *acknowledged*
// version is used as the merge ancestor. A failed request never advances it.
export function createSync(lib: Library, request: Send, active: Check = () => true) {
  const send: Send = async input => {
    if (!active()) throw new Error('Disconnected')
    const response = await request(input)
    if (!active()) throw new Error('Disconnected')
    return response
  }
  const seen = new Map<string, string>()
  let lastScan = 0
  return async () => {
    const remote = manifest.parse(await send({ op: 'list' }))
    const prefix = 'base:' + remote.library + ':'
    await syncPreferences(lib, remote.prefs, prefix + 'prefs', send, active)
    const localItems = new Map((await inventory(lib)).map(i => [itemKey(i), i]))
    const remoteItems = new Map(remote.items.map(i => [itemKey(i), i]))
    // A periodic content pass also catches changes preserving modification times.
    if (Date.now() - lastScan > 60_000) { seen.clear(); lastScan = Date.now() }
    let failed = 0
    let conflicts = 0
    let deferred = false
    for (const key of new Set([...localItems.keys(), ...remoteItems.keys()])) {
      if (!active()) break
      const left = localItems.get(key)
      const right = remoteItems.get(key)
      const { kind, id } = (left ?? right)!
      const item = { kind, id }
      const baseKey = prefix + key
      const stamp = JSON.stringify([left?.stamp, right?.stamp])
      if (seen.get(baseKey) === stamp) continue
      if (lib.busy(item)) { deferred = true; continue }
      try {
        const base = await read<string>(baseKey)
        const ours = await readText(lib, item)
        const theirs = right || base ? z.string().nullable().parse(await send({ op: 'read', item })) : null
        if (ours === theirs) {
          if (ours && ours !== base) await write(baseKey, ours)
          seen.set(baseKey, stamp)
          continue
        }
        if (base && !ours && base === theirs) {
          // Permanent deletion in the browser stays local. The desktop still
          // owns the file. A subsequent edit there makes it appear again here.
          seen.set(baseKey, stamp)
          continue
        }
        if (base && !theirs && base === ours) {
          // A desktop hard delete must not be undone by an untouched web cache.
          // Keep a recoverable copy and never remove the map under a live editor.
          if (lib.open(item) || !active()) { deferred = true; continue }
          await lib.archive(ours, false)
          if (await readText(lib, item) !== ours || !active() || lib.open(item)) continue
          if (kind === 'map') await lib.maps.remove(id)
          else await lib.templates.remove(id)
          lib.removed(item)
          continue
        }
        if (theirs) await pullAssets(lib, item, theirs, send, active)
        let text = theirs ?? ours!
        let conflict = false
        if (ours && theirs) {
          if (base === theirs) text = ours
          else if (base !== ours) {
            const merge = mergeMapTexts(base ?? null, ours, theirs)
            conflict = !!(merge.conflicts || merge.rescued)
            text = merge.text
          }
        }
        if (text !== theirs) {
          await pushAssets(lib, item, text, send)
          if (await send({ op: 'write', item, expected: theirs && await digest(theirs), text, conflict }) !== true) {
            deferred = true
            continue
          }
          // Keep the competing remote snapshot on the device resolving the
          // conflict, too. Its user may be unable to access desktop history.
          if (theirs && conflict) await lib.archive(theirs, true)
        }
        if (text !== ours && !await install(lib, item, ours && await digest(ours), text, conflict, active)) {
          deferred = true
          continue
        }
        if (conflict) conflicts++
        if (active()) await write(baseKey, text)
      } catch {
        // Keep syncing the other maps even if one file is unsupported or corrupt.
        failed++
      }
    }
    return { failed, conflicts, deferred }
  }
}

export function startLibrarySync(request: (input: unknown) => Promise<unknown>, onStatus: (status: Status, info?: string) => void) {
  let stopped = false
  let running = false
  let timer: ReturnType<typeof setTimeout>
  const sync = createSync(library, request, () => !stopped)
  const tick = async () => {
    if (stopped || running) return
    clearTimeout(timer)
    running = true
    let delay = 2000
    const slow = setTimeout(() => { if (!stopped) onStatus('syncing') }, 500)
    try {
      // Same-origin tabs share a cache and merge baseline. Avoid racing another
      // tab's merge or snapshot update. A skipped poll tries again normally.
      const result = navigator.locks
        ? await navigator.locks.request('mindroot.desktop.sync', { ifAvailable: true }, lock => lock ? sync() : undefined)
        : await sync()
      if (stopped || !result) return
      const { failed, conflicts, deferred } = result
      if (failed) onStatus('error', t(`${failed} items could not sync. Your copies are safe.`, `有 ${failed} 项未能同步，已保留本地版本。`))
      else if (conflicts) onStatus('conflict', t('Merged competing edits. Earlier versions are in sync history.', '已合并冲突，可在同步历史中恢复之前的版本。'))
      else if (deferred) onStatus('syncing', t('Waiting for the current edit to finish.', '正在等待当前编辑完成。'))
      else onStatus('online')
    } catch {
      delay = 5000
      if (!stopped) onStatus('offline', t('Changes are kept locally until the desktop reconnects.', '已在本地保留修改，桌面端重新连接后将自动同步。'))
    } finally {
      clearTimeout(slow)
      running = false
      if (!stopped) timer = setTimeout(tick, delay)
    }
  }
  onStatus('syncing')
  void tick()
  window.addEventListener('online', tick)
  window.addEventListener('focus', tick)
  return () => {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('online', tick)
    window.removeEventListener('focus', tick)
  }
}
