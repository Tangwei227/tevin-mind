import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uid } from '../src/core/ids'
import { addChild, createDoc, syncMeta } from '../src/core/tree'
import type { MapDoc } from '../src/core/types'
import { sha256Hex } from '../src/io/assets'
import { store } from '../src/io/storage'
import { createSync, listLocalVersions, restoreLocalVersion, startLibrarySync } from '../src/sync/desktop'
import { archive } from '../src/sync/desktop/history'
import { createLibraryHandler, readText, type Library } from '../src/sync/desktop/library'
import { CHUNK, digest, encode, type Preferences } from '../src/sync/desktop/protocol'

function replica() {
  const id = uid()
  const docs = new Map<string, MapDoc>()
  const templates = new Map<string, MapDoc>()
  const files = new Map<string, Uint8Array>()
  let prefs: Preferences = { language: 'en', theme: 'light', tool: 'pan' }
  const lib: Library = {
    id: () => id,
    maps: {
      list: async () => Array.from(docs.values(), d => d.meta),
      load: async id => structuredClone(docs.get(id) ?? null),
      save: async doc => { syncMeta(doc); docs.set(doc.meta.id, structuredClone(doc)) },
      saveCache: async () => {},
      remove: async id => { docs.delete(id) },
    },
    templates: {
      list: async () => Array.from(templates, ([id, doc]) => ({ id, doc: structuredClone(doc) })),
      save: async (id, doc) => { templates.set(id, structuredClone(doc)) },
      remove: async id => { templates.delete(id) },
    },
    assets: {
      exists: async name => files.has(name),
      save: async (name, data) => { files.set(name, data) },
      load: async name => { if (!files.has(name)) throw Error('Missing'); return files.get(name)! },
    },
    apply: p => { prefs = p }, preferences: () => prefs,
    archive: vi.fn(async () => {}), busy: () => false, open: () => false, changed: vi.fn(), removed: vi.fn(),
  }
  return { lib, docs, files, templates }
}
afterEach(() => vi.unstubAllGlobals())

describe('Paired local libraries', () => {
  it('merges both libraries on pairing, syncs templates, trash, restore and only whitelisted preferences', async () => {
    const desktop = replica()
    const web = replica()
    const onDesk = createDoc('Desktop')
    const onWeb = createDoc('Browser')
    await desktop.lib.maps.save(onDesk)
    await web.lib.maps.save(onWeb)
    await desktop.lib.templates.save('custom', createDoc('Custom template'))
    desktop.lib.apply({ language: 'zh', theme: 'dark', tool: 'select' })
    const handle = createLibraryHandler(desktop.lib)
    const run = createSync(web.lib, handle)
    expect(await run()).toEqual({ failed: 0, conflicts: 0, deferred: false })
    expect(web.docs.size).toBe(2)
    expect(desktop.docs.size).toBe(2)
    expect(web.templates.get('custom')?.meta.title).toBe('Custom template')
    expect(web.lib.preferences()).toEqual(desktop.lib.preferences())
    web.lib.apply({ language: 'en', theme: 'dark', tool: 'select' })
    desktop.lib.apply({ language: 'zh', theme: 'light', tool: 'select' })
    onDesk.meta.trashedAt = Date.now()
    await desktop.lib.maps.save(onDesk)
    expect((await run()).failed).toBe(0)
    expect(web.docs.get(onDesk.meta.id)?.meta.trashedAt).toBe(onDesk.meta.trashedAt)
    expect(desktop.lib.preferences()).toEqual({ language: 'en', theme: 'light', tool: 'select' })
    web.docs.get(onDesk.meta.id)!.meta.trashedAt = null
    await run()
    expect(desktop.docs.get(onDesk.meta.id)?.meta.trashedAt).toBeNull()
    await expect(handle({ op: 'prefs', before: desktop.lib.preferences(), next: { ...web.lib.preferences(), token: 'private' } })).rejects.toThrow()
    await web.lib.maps.remove(onDesk.meta.id)
    await run()
    expect(desktop.docs.has(onDesk.meta.id)).toBe(true)
    await desktop.lib.maps.remove(onWeb.meta.id)
    await run()
    expect(web.docs.has(onWeb.meta.id)).toBe(false)
    expect(web.lib.archive).toHaveBeenCalled()
  })

  it('keeps the last agreed version offline and merges edits to different nodes after a browser restart', async () => {
    const left = replica()
    const right = replica()
    const doc = createDoc('Original')
    const child = addChild(doc, doc.root, 'Child')
    const id = doc.meta.id
    await left.lib.maps.save(doc)
    const handle = createLibraryHandler(right.lib)
    await createSync(left.lib, handle)()
    left.docs.get(id)!.nodes[child].text = 'Edited offline'
    left.docs.get(id)!.meta.updatedAt += 1
    right.docs.get(id)!.nodes[doc.root].text = 'Edited on desktop'
    right.docs.get(id)!.meta.updatedAt += 2
    await expect(createSync(left.lib, () => Promise.reject(Error('Offline')))()).rejects.toThrow('Offline')
    const run = createSync(left.lib, handle)
    expect(await run()).toEqual({ failed: 0, conflicts: 0, deferred: false })
    for (const { docs } of [left, right]) {
      expect(docs.get(id)!.nodes[child].text).toBe('Edited offline')
      expect(docs.get(id)!.nodes[doc.root].text).toBe('Edited on desktop')
    }
    left.docs.get(id)!.nodes[child].text = 'Web edit'
    left.docs.get(id)!.meta.updatedAt += 2
    right.docs.get(id)!.nodes[child].text = 'Desktop edit'
    right.docs.get(id)!.meta.updatedAt += 1
    expect((await run()).conflicts).toBe(1)
    expect(right.docs.get(id)!.nodes[child].text).toBe('Web edit')
    expect(right.lib.archive).toHaveBeenCalledWith(expect.stringContaining('Desktop edit'), true)
  })

  it('checks revisions and revocation immediately before writing and defers updates during typing', async () => {
    const web = replica()
    const desktop = replica()
    const doc = createDoc('First')
    const item = { id: doc.meta.id, kind: 'map' as const }
    const handle = createLibraryHandler(desktop.lib)
    await web.lib.maps.save(doc)
    desktop.lib.busy = () => true
    const run = createSync(web.lib, handle)
    expect((await run()).deferred).toBe(true)
    expect(desktop.docs.size).toBe(0)
    desktop.lib.busy = () => false
    await run()
    const expected = await digest((await readText(web.lib, item))!)
    desktop.docs.get(item.id)!.nodes[doc.root].text = 'newer edit'
    const text = await readText(web.lib, item)
    const write = { op: 'write', item, expected, text, conflict: false }
    expect(await handle(write)).toBe(false)
    const current = await digest((await readText(desktop.lib, item))!)
    let active = true
    desktop.lib.archive = async () => { active = false }
    expect(await handle({ ...write, expected: current }, () => active)).toBe(false)
    expect(desktop.docs.get(item.id)!.nodes[doc.root].text).toBe('newer edit')
  })

  it('chunks attachments, verifies content and rejects arbitrary files and unrelated assets', async () => {
    const web = replica()
    const desktop = replica()
    const doc = createDoc('File example')
    const bytes = new Uint8Array(CHUNK + 1).fill(7)
    const name = await sha256Hex(bytes) + '.pdf'
    doc.nodes[doc.root].attachments = [{ id: uid(), asset: name, name: 'File.pdf', size: bytes.length, mime: 'application/pdf' }]
    web.files.set(name, bytes)
    await web.lib.maps.save(doc)
    const handle = createLibraryHandler(desktop.lib)
    expect((await createSync(web.lib, handle)()).failed).toBe(0)
    expect(desktop.files.get(name)?.byteLength).toBe(bytes.byteLength)
    const second = replica()
    // Each browser has an independent base store. A fresh namespace emulates a second profile.
    const secondHandler = createLibraryHandler({ ...desktop.lib, id: () => "newLibrary" })
    expect((await createSync(second.lib, secondHandler)()).failed).toBe(0)
    expect(await sha256Hex(second.files.get(name)!)).toBe(name.split('.')[0])
    await expect(handle({ op: 'has', asset: '../.config/settings' })).rejects.toThrow()
    const forged = '0'.repeat(64) + '.jpg'
    await expect(handle({ op: 'upload', asset: forged, index: 0, last: true, data: encode(bytes.slice(0, 10)) })).rejects.toThrow('Invalid attachment content')
    const item = { kind: 'map', id: doc.meta.id }
    await expect(handle({ op: 'download', item, asset: forged, index: 0 })).rejects.toThrow('Not a library attachment')
    await expect(handle({ op: 'remove', item })).rejects.toThrow()
  })

  it('resumes a real IndexedDB cache on reconnect and stops when the paired session ends', async () => {
    const desktop = replica()
    const remote = createDoc('From desktop')
    const local = createDoc('From browser')
    await desktop.lib.maps.save(remote)
    await store.save(local)
    let offline = true
    const handle = createLibraryHandler(desktop.lib)
    const request = vi.fn(async (input: unknown) => {
      if (offline) throw new Error('Disconnected')
      return handle(input)
    })
    const status = vi.fn()
    const stop = startLibrarySync(request, status)
    try {
      await vi.waitFor(() => expect(status).toHaveBeenCalledWith('offline', expect.any(String)))
      expect(await store.load(remote.meta.id)).toBeNull()
      offline = false
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(status).toHaveBeenCalledWith('online'))
      expect((await store.load(remote.meta.id))?.meta.title).toBe('From desktop')
      expect(desktop.docs.get(local.meta.id)?.meta.title).toBe('From browser')
    } finally { stop() }
    request.mockClear()
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('focus'))
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects malformed incoming references before touching storage', async () => {
    const web = replica()
    const desktop = replica()
    const doc = createDoc('Review')
    const item = { kind: 'map' as const, id: doc.meta.id }
    await web.lib.maps.save(doc)
    const text = (await readText(web.lib, item))!
    const handle = createLibraryHandler(desktop.lib)
    const write = { op: 'write', item, expected: null, conflict: false }
    for (const invalid of [
      text.replace('"text":"Review"', '"text":"Review","link":"javascript:alert(1)"'),
      text.replace('"text":"Review"', '"text":"Review","image":{"asset":"../../other.png","w":1,"h":1}'),
      text.replace('"text":"Review"', '"text":"Review","image":{"src":"https://example.org/image","w":1,"h":1}'),
      text.replace(doc.meta.id, 'otherId'),
    ]) await expect(handle({ ...write, text: invalid })).rejects.toThrow()
    expect(desktop.docs.size).toBe(0)
    expect(desktop.files.size).toBe(0)
  })

  it('preserves inline pictures and restores a previous version as a new independent document', async () => {
    const web = replica()
    const desktop = replica()
    const doc = createDoc('Old title')
    const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
    doc.nodes[doc.root].image = { src, w: 1, h: 1 }
    await web.lib.maps.save(doc)
    const handle = createLibraryHandler(desktop.lib)
    expect((await createSync(web.lib, handle)()).failed).toBe(0)
    expect(desktop.docs.get(doc.meta.id)?.nodes[doc.root].image?.src).toBe(src)
    const noMedia = createDoc('Restore me')
    await web.lib.maps.save(noMedia)
    const text = (await readText(web.lib, { id: noMedia.meta.id, kind: 'map' }))!
    await archive(text, true)
    const [version] = await listLocalVersions()
    expect(version.title).toBe('Restore me')
    expect(version.conflict).toBe(true)
    const restoredId = await restoreLocalVersion(version.key)
    expect(restoredId).not.toBe(noMedia.meta.id)
    expect((await store.load(restoredId))?.meta.title).toBe('Restore me')
  })
})
