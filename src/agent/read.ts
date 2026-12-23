import { uid } from '../core/ids'
import { toOpml } from '../core/export/opml'
import { toMarkdown, exportJson } from '../core/outline'
import { searchNodes } from '../core/search'
import { collectTasks } from '../core/tasks'
import { orderedIds, plainTitle, subtreeIds } from '../core/tree'
import type { MapDoc, MapMeta } from '../core/types'
import { bytesToDataUrl } from '../io/assets'
import { buildHtmlPage, buildPdf, buildPng, buildSvg } from '../io/exporters'
import { store } from '../io/storage'
import { activeFocus, useDoc } from '../state/doc'
import { usePresent } from '../state/present'
import { useUi } from '../state/ui'
import { useView } from '../state/view'
import type { Input } from './tools'

export interface Access { write: boolean; library: boolean; active?: () => boolean }
export function checkSession(access: Access) {
  if (access.active && !access.active()) throw new Error('The pairing or request expired. Check state before retrying.')
}

// A document snapshot is immutable. Distinct edits in the same millisecond still get different IDs.
const revisions = new WeakMap<MapDoc, string>()
export function revision(doc: MapDoc) {
  if (!revisions.has(doc)) revisions.set(doc, uid(16))
  return revisions.get(doc)!
}

function metadata(m: MapMeta) {
  const { id, title, tags, nodeCount, createdAt, updatedAt, starred, trashedAt } = m
  return { id, title, tags, nodeCount, createdAt, updatedAt, starred: !!starred, trashedAt: trashedAt ?? null }
}
function describe(doc: MapDoc) {
  return { ...metadata(doc.meta), title: plainTitle(doc), root: doc.root, nodeCount: Object.keys(doc.nodes).length,
    revision: doc === useDoc.getState().doc ? revision(doc) : null }
}

export function status({ write, library }: Access) {
  const state = useDoc.getState()
  const { outlineOpen, inspectorOpen, canvasTool, themeMode, tagFilter } = useUi.getState()
  const { active, step, mode, steps } = usePresent.getState()
  return { connected: true, permissions: { read: true, write, library }, map: state.doc ? describe(state.doc) : null,
    selection: state.selection, editing: state.editingId, saveState: state.saveState, canUndo: !!state.past.length, canRedo: !!state.future.length,
    view: { outlineOpen, inspectorOpen, canvasTool, themeMode, tagFilter, focus: activeFocus(state), zoom: useView.getState().k,
      presentation: active ? { step, mode, count: steps.length } : null } }
}

function paginate<T>(items: T[], { offset = 0, limit = 100 }: { offset?: number; limit?: number }) {
  return { total: items.length, nextOffset: offset + limit < items.length ? offset + limit : null, items: items.slice(offset, offset + limit) }
}

export async function listMaps(args: Input<'mindroot_list_maps'>) {
  const q = args.query?.trim().toLowerCase()
  const maps = (await store.list()).filter(m => !!m.trashedAt === !!args.trashed &&
    (args.starred === undefined || !!m.starred === args.starred) && (!args.tag || m.tags.includes(args.tag)) &&
    (!q || [m.title, m.search, ...m.tags].some(value => value?.toLowerCase().includes(q))))
  return paginate(maps.sort((a,b) => b.updatedAt - a.updatedAt).map(metadata), args)
}

export async function loadMap(access: Access, id?: string) {
  checkSession(access)
  const current = useDoc.getState().doc
  if (current && (!id || current.meta.id === id)) return current
  if (!id) throw new Error('No map is open.')
  if (!access.library) throw new Error('Only the current map is shared. Enable library access in Mindroot.')
  const doc = await store.load(id)
  if (!doc || doc.meta.trashedAt) throw new Error('Map not found or in trash.')
  return doc
}

export async function readMap(args: Input<'mindroot_read_map'>, access: Access) {
  const doc = await loadMap(access, args.mapId)
  const { root, layout, edge, themeId, bg, dir, font, customTheme, relations, groups, summaries } = doc
  if (args.nodeId && !Object.hasOwn(doc.nodes, args.nodeId)) throw new Error('Unknown branch.')
  const selection = useDoc.getState().doc === doc ? useDoc.getState().selection : null
  if (args.selectionOnly && !selection) throw new Error('Only the active map has a selection.')
  const ids = args.nodeId ? subtreeIds(doc, args.nodeId) : orderedIds(doc)
  const { items, ...page } = paginate(args.selectionOnly ? ids.filter(id => selection!.includes(id)) : ids, args)
  const nodes = items.map(id => {
    const { image, ...node } = doc.nodes[id]
    return image ? { ...node, image: { w: image.w, h: image.h } } : node
  })
  return { map: describe(doc), root, selection, layout, edge, themeId, bg, dir, font, customTheme, nodes, relations, groups, summaries, ...page }
}

export async function find(args: Input<'mindroot_search'> | Input<'mindroot_tasks'>, access: Access, tasks: boolean) {
  if (args.allMaps && (!access.library || args.mapId)) throw new Error('allMaps requires library access and no mapId.')
  const search = args as Input<'mindroot_search'>
  const filter = args as Input<'mindroot_tasks'>
  if (!tasks && !search.query && !search.tag) throw new Error('Provide query or tag.')
  const ids = args.allMaps ? (await store.list()).filter(m => !m.trashedAt).map(m => m.id) : [args.mapId]
  const results: object[] = []
  const end = (args.offset ?? 0) + (args.limit ?? 100)
  let total = 0
  for (const id of ids) {
    const doc = await loadMap(access, id)
    const matches = tasks
      ? collectTasks(doc).filter(t => (filter.done === undefined || t.done === filter.done) && (!filter.dueBy || (t.due && t.due <= filter.dueBy)))
      : (search.query ? searchNodes(doc, search.query) : orderedIds(doc).map(id => ({ id, field: 'tag' })))
        .filter(hit => !search.tag || doc.nodes[hit.id].tags?.includes(search.tag))
        .map(hit => ({ nodeId: hit.id, field: hit.field, text: doc.nodes[hit.id].text }))
    for (const item of matches) {
      if (total >= (args.offset ?? 0) && total < end) results.push({ mapId: doc.meta.id, mapTitle: plainTitle(doc), ...item })
      total++
    }
  }
  return { items: results, total, nextOffset: total > end ? end : null }
}

async function base64(blob: Blob) {
  if (blob.size > 11 * 1024 * 1024) throw new Error('Export too large. Try a lower scale or a text format.')
  const url = bytesToDataUrl(new Uint8Array(await blob.arrayBuffer()), blob.type)
  return url.slice(url.indexOf(',') + 1)
}

export async function exportMap(args: Input<'mindroot_export'>, access: Access) {
  const doc = await loadMap(access, args.mapId)
  const options = { dark: args.dark ?? useUi.getState().dark, transparent: !!args.transparent, scale: args.scale ?? 1 }
  const result = (mimeType: string, data: string) => ({ format: args.format, mimeType, data })
  switch (args.format) {
    case 'md': return result('text/markdown', toMarkdown(doc))
    case 'opml': return result('text/x-opml', toOpml(doc))
    case 'json': return result('application/json', exportJson(doc))
    case 'html': return result('text/html', await buildHtmlPage(doc))
    case 'svg': return result('image/svg+xml', (await buildSvg(doc, options)).svg)
    case 'png': return result('image/png', await base64((await buildPng(doc, options)).blob))
    case 'pdf': return result('application/pdf', await base64(new Blob([new Uint8Array(await buildPdf(doc, options))])))
  }
}
