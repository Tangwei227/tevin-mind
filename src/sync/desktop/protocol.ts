import { z } from 'zod'
import { mapId } from '../../agent/editSchema'
import { validateImport, verifyImage } from '../../agent/import'
import { parseDocText, serializeDoc, type RawDoc } from '../../core/format'
import { sanitizeDoc } from '../../core/outline'
import { SCHEMA_VERSION, type MapDoc } from '../../core/types'
import { bytesToDataUrl, collectAssets, dataUrlToBytes, hydrateImages, sha256Hex, type AssetIO } from '../../io/assets'
import { MAX_ATTACHMENT } from '../../io/attachments'

const sha = z.string().regex(/^[0-9a-f]{64}$/)
const asset = z.string().regex(/^[0-9a-f]{64}\.[0-9a-z]{1,8}$/).refine(s => !s.endsWith('.tmp'))
const attachment = z.strictObject({
  id: mapId, asset, name: z.string().max(200), mime: z.string().max(256), size: z.number().int().positive().max(MAX_ATTACHMENT),
})
const image = z.strictObject({ asset: asset.refine(s => /\.(png|jpg)$/.test(s)), w: z.number().int().min(1).max(1024), h: z.number().int().min(1).max(1024) })
export const prefs = z.strictObject({
  language: z.enum(['zh', 'en']), theme: z.enum(['light', 'dark', 'system']), tool: z.enum(['pan', 'select']),
})
export type Preferences = z.infer<typeof prefs>
export const item = z.strictObject({ kind: z.enum(['map', 'template']), id: mapId })
export type Item = z.infer<typeof item>
export const itemKey = ({ kind, id }: Item) => kind + ':' + id
export const manifest = z.strictObject({
  library: mapId, prefs,
  items: z.array(item.extend({ stamp: z.string() })),
})
const chunkIndex = z.number().int().min(0).max(31)
export const CHUNK = 1024 * 1024
export const chunk = z.string().max(Math.ceil(CHUNK / 3) * 4).regex(/^[a-zA-Z0-9+/]+={0,2}$/)
export const requestSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('prefs'), before: prefs, next: prefs }),
  z.strictObject({ op: z.literal('read'), item }),
  z.strictObject({ op: z.literal('write'), item, expected: sha.nullable(), text: z.string().min(1).max(12 * 1024 * 1024), conflict: z.boolean() }),
  z.strictObject({ op: z.literal('has'), asset }),
  z.strictObject({ op: z.literal('download'), item, asset, index: chunkIndex }),
  z.strictObject({ op: z.literal('upload'), asset, index: chunkIndex, last: z.boolean(), data: chunk }),
])
export type Request = z.infer<typeof requestSchema>
export const digest = (text: string) => sha256Hex(new TextEncoder().encode(text))
export const encode = (bytes: Uint8Array) => bytesToDataUrl(bytes, 'application/octet-stream').split(',')[1]
export const decode = (value: unknown) => dataUrlToBytes('data:image/png;base64,' + chunk.parse(value))!.bytes

export async function serialize(doc: MapDoc, io: AssetIO) {
  const refs = await collectAssets(doc, io)
  return serializeDoc(doc, src => refs.get(src))
}

// Validate all paths before doing any I/O. The editor schema deliberately allows
// no external image URLs, arbitrary node metadata, executable markup or plugin data.
export function inspect(text: string, item: Item) {
  const raw = parseDocText(text)
  if (item.kind === 'map' && raw.meta?.id !== item.id) throw new Error('Map ID mismatch')
  const names = new Set<string>()
  const clean: RawDoc = { ...raw, v: SCHEMA_VERSION, nodes: {} }
  for (const [id, node] of Object.entries<RawDoc>(raw.nodes ?? {})) {
    if (id in Object.prototype || id === 'prototype') throw new Error('Invalid node ID')
    const { attachments, image: img, ...fields } = node
    if (img) names.add(image.parse(img).asset)
    if (attachments) for (const a of z.array(attachment).max(256).parse(attachments)) names.add(a.asset)
    clean.nodes[id] = fields
  }
  validateImport(clean)
  return { names, raw }
}

export async function materialize(text: string, item: Item, io: AssetIO) {
  const { raw } = inspect(text, item)
  const missing = await hydrateImages(raw, io)
  if (missing.length) throw new Error('Image not available')
  const doc = sanitizeDoc(raw)
  const verified = new Set<string>()
  for (const node of Object.values(doc.nodes)) {
    if (node.image && !verified.has(node.image.src)) {
      await verifyImage(node.image)
      verified.add(node.image.src)
    }
    for (const a of node.attachments ?? []) {
      if (!await io.exists(a.asset)) throw new Error('Attachment not available')
    }
  }
  return doc
}

export async function receiveAsset(name: string, bytes: Uint8Array, io: AssetIO, active: () => boolean) {
  if (bytes.length > MAX_ATTACHMENT || await sha256Hex(bytes) !== name.split('.')[0]) throw new Error('Invalid attachment content')
  if (!active()) throw new Error('Disconnected')
  await io.save(name, bytes)
}
