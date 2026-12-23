import { uid } from '../../core/ids'
import { assetIO, docFromText, idbTx, prepareForSave, store } from '../../io/storage'
import { refreshLibrary } from '../../state/library'

export const read = <T>(key: string) => idbTx<T | undefined>('desktop', 'readonly', s => s.get(key))
export const write = async (key: string, data: unknown) => void await idbTx('desktop', 'readwrite', s => s.put(data, key))

interface Version { key: string; title: string; at: number; conflict: boolean }

export async function listLocalVersions(): Promise<Version[]> {
  return await read<Version[]>('versions') ?? []
}

// Snapshots use the native compact map format. Media stay in the content-addressed
// asset store, so an edit to a large illustrated map doesn't duplicate its images.
export async function archive(text: string, conflict: boolean) {
  const versions = await listLocalVersions()
  const at = Date.now()
  const key = 'version:' + uid(16)
  const title = JSON.parse(text.slice(0, text.indexOf('\n'))).meta.title as string
  versions.unshift({ key, title, at, conflict })
  const old = versions.splice(50)
  await write(key, text)
  await write('versions', versions)
  for (const v of old) await idbTx('desktop', 'readwrite', s => s.delete(v.key))
}

export async function restoreLocalVersion(key: string): Promise<string> {
  if (!key.startsWith('version:')) throw new Error('Invalid recovery point')
  const text = await read<string>(key)
  if (!text) throw new Error('This recovery point is no longer available')
  const doc = await docFromText(text, assetIO)
  const now = Date.now()
  doc.meta = { ...doc.meta, id: uid(12), createdAt: now, updatedAt: now, trashedAt: null }
  await store.save(prepareForSave(doc))
  void refreshLibrary()
  return doc.meta.id
}
