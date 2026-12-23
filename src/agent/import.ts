import { z } from 'zod'
import { fromFreeMind } from '../core/import/freemind'
import { fromObsidianCanvas } from '../core/import/obsidian'
import { fromOpml } from '../core/import/opml'
import { importJson } from '../core/outline'
import { SCHEMA_VERSION, type MapDoc, type NodeImage } from '../core/types'
import { dataUrlToBytes } from '../io/assets'
import { color, id, imageSchema, label, mapChanges, mapId, nodeChanges, position, relationFields } from './editSchema'

const maxNodes = 5000
const maxDepth = 128
const tooLarge = 'A map import supports up to 5000 nodes and 128 levels.'
const invalidTree = 'Invalid map tree. Check node IDs, parents, children and floating positions.'

const text = nodeChanges.shape.text.unwrap()
const node = z.strictObject({
  ...nodeChanges.shape,
  id, parentId: id.nullable(), children: z.array(id).max(maxNodes), text,
  mapLink: z.strictObject({ mapId, nodeId: id.optional() }).optional(),
  checklist: z.array(z.strictObject({ id, text: label, done: z.boolean() })).max(200).optional(),
  pos: z.strictObject(position).optional(),
  attachments: z.array(z.never()).max(0).optional(),
  image: imageSchema.optional(),
}).refine(n => !Object.entries(n).some(([k, v]) => k !== 'parentId' && v === null))

const style = mapChanges.shape
const meta = z.strictObject({
  id: mapId, title: text, createdAt: z.number(), updatedAt: z.number(), nodeCount: z.number().int().nonnegative(),
  tags: style.tags.unwrap(), starred: style.starred, trashedAt: z.number().nullish(),
  // Derived fields from JSON exports are discarded by importJson before storage.
  thumb: z.string().optional(), search: z.string().optional(),
})
const documentSchema = z.strictObject({
  v: z.literal(SCHEMA_VERSION), meta, root: id, nodes: z.record(id, node),
  layout: style.layout.unwrap(), edge: style.edge.unwrap(), themeId: style.themeId.unwrap(), bg: style.bg.unwrap(),
  font: style.font, dir: style.dir, customTheme: style.customTheme.unwrap().unwrap().optional(),
  relations: z.array(z.strictObject({ id, from: id, to: id, ...relationFields })).max(maxNodes),
  groups: z.array(z.strictObject({ id, ids: z.array(id).min(1).max(maxNodes), label: label.optional(), color: color.optional() })).max(maxNodes).optional(),
  summaries: z.array(z.strictObject({ id, parentId: id, from: id, to: id, label })).max(maxNodes).optional(),
})

/** Validate native JSON before the repairing importer recurses or copies unknown fields. */
export function validateImport(value: unknown): asserts value is MapDoc {
  const doc = value as MapDoc
  const keys = Object.keys(doc?.nodes ?? {})
  if (keys.length > maxNodes) throw new Error(tooLarge)
  if (keys.some(key => key in Object.prototype || key === 'prototype')) throw new Error(invalidTree)
  const result = documentSchema.safeParse(doc)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(`Invalid map field ${issue.path.join('.') || 'document'}: ${issue.message.slice(0, 180)}`)
  }
  if (doc.nodes[doc.root]?.parentId !== null) throw new Error(invalidTree)
  const stack: [string, number][] = []
  for (const key of keys) {
    const n = doc.nodes[key]
    if (n.id !== key || !!n.pos !== (key !== doc.root && n.parentId === null)) throw new Error(invalidTree)
    if (n.parentId === null) stack.push([key, 1])
  }
  const seen = new Set<string>()
  while (stack.length) {
    const [key, depth] = stack.pop()!
    if (depth > maxDepth) throw new Error(tooLarge)
    if (seen.has(key)) throw new Error(invalidTree)
    seen.add(key)
    for (const child of doc.nodes[key].children) {
      if (doc.nodes[child]?.parentId !== key) throw new Error(invalidTree)
      stack.push([child, depth + 1])
    }
  }
  if (seen.size !== keys.length) throw new Error(invalidTree)
}

// A highly compressed raster can be much larger than the supplied w/h. Check its
// header before asking the browser to allocate the bitmap, then verify the result.
function matchesRasterSize(bytes: Uint8Array, { w, h }: NodeImage) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes[0] === 0x89) { // PNG IHDR
    return bytes.length >= 24 && data.getUint32(12) === 0x49484452 && data.getUint32(16) === w && data.getUint32(20) === h
  }
  // JPEG segments after SOI. Stop at the first frame header or scan.
  let i = 2
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    while (bytes[i] === 0xff) i++
    const marker = bytes[i++]
    if (i + 2 > bytes.length || marker === 0xda || marker === 0xd9) break
    const size = data.getUint16(i)
    if (size < 2 || i + size > bytes.length) break
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return size >= 8 && data.getUint16(i + 3) === h && data.getUint16(i + 5) === w
    }
    i += size
  }
  return false
}

export async function verifyImage(image: NodeImage): Promise<void> {
  if (!imageSchema.safeParse(image).success) throw new Error('Use an inline PNG or JPEG of at most 1024 × 1024 pixels.')
  const data = dataUrlToBytes(image.src)
  if (!data || typeof createImageBitmap !== 'function') throw new Error('Unable to verify the embedded image.')
  if (!matchesRasterSize(data.bytes, image)) throw new Error('Invalid embedded image dimensions.')
  const bitmap = await createImageBitmap(new Blob([data.bytes as BlobPart], { type: data.ext === 'png' ? 'image/png' : 'image/jpeg' }))
  const valid = bitmap.width === image.w && bitmap.height === image.h
  bitmap.close()
  if (!valid) throw new Error('Invalid embedded image dimensions.')
}

async function checkImages(doc: MapDoc) {
  let pixels = 0
  let count = 0
  for (const { image } of Object.values(doc.nodes)) {
    if (!image) continue
    pixels += image.w * image.h
    if (++count > 128 || pixels > 16 * 1024 * 1024) throw new Error('Import up to 128 inline images totaling 16 megapixels.')
    await verifyImage(image)
  }
}

// Bound lists before per-entry validation and generic trees before allocating node IDs.
function checkJsonSize(raw: unknown, generic: boolean) {
  const stack = [raw]
  let objects = 0
  while (stack.length) {
    const value = stack.pop()
    if (!value || typeof value !== 'object') continue
    if (generic && !Array.isArray(value) && ++objects > maxNodes) throw new Error(tooLarge)
    const children = Array.isArray(value) ? value : Object.values(value)
    if (children.length > maxNodes) throw new Error(tooLarge)
    for (const child of children) if (child && typeof child === 'object') stack.push(child)
  }
}

// The Canvas importer recursively expands edges by source ID. Duplicate IDs could
// expand the same descendants many times even when the input file is tiny.
function checkCanvas(value: unknown) {
  const { nodes } = z.object({
    nodes: z.array(z.object({ id: z.string().min(1), type: z.string().optional() })).max(maxNodes),
    edges: z.array(z.unknown()).max(maxNodes).optional(),
  }).parse(value)
  if (new Set(nodes.map(n => n.id)).size !== nodes.length) throw new Error('Duplicate Canvas card ID.')
  const groups = nodes.filter(n => n.type === 'group').length
  if (groups * (nodes.length - groups) > 100000) throw new Error('Too many Canvas group and card combinations.')
}

export async function importFile(format: 'opml' | 'mm' | 'canvas' | 'json', content: string): Promise<MapDoc> {
  let doc: MapDoc
  if (format === 'opml' || format === 'mm') {
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(content)) throw new Error('XML declarations for DTDs or entities are unsupported.')
    if ((content.match(format === 'mm' ? /<node\b/g : /<outline\b/g) ?? []).length > maxNodes) throw new Error(tooLarge)
    doc = format === 'opml' ? fromOpml(content) : fromFreeMind(content)
  } else {
    const raw = JSON.parse(content)
    const canvas = format === 'canvas' || (Array.isArray(raw?.nodes) && Array.isArray(raw.edges))
    const native = raw?.root || (raw?.nodes && !Array.isArray(raw.nodes))
    checkJsonSize(raw, !canvas && !native)
    if (canvas) {
      checkCanvas(raw)
      doc = fromObsidianCanvas(content, 'Import')
    } else if (native) {
      validateImport(raw)
      await checkImages(raw)
      return importJson(content)
    } else {
      // Generic JSON trees only contribute text and notes through the core importer.
      doc = importJson(content)
    }
  }
  validateImport(doc)
  return doc
}
