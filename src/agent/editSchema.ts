import { z } from 'zod'
import { isDueDate } from '../core/tasks'
import { THEMES } from '../core/themes'

// IDs are never used as paths or patch keys. Resolve aliases against this batch only.
const safeName = (s: string) => !(s in Object.prototype) && s !== 'prototype'
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).refine(safeName)
export const mapId = id.max(64)
const ref = z.string().regex(/^\$?[a-zA-Z0-9_-]{1,128}$/).refine(safeName)
const as = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/).refine(s => safeName(s) && s !== 'root').optional()
const index = z.number().int().nonnegative().optional().describe('Final zero-based child position. Omit to append.')
export const position = { x: z.number().min(-1e6).max(1e6), y: z.number().min(-1e6).max(1e6) }

// Only the raster data URLs produced by readImage. Never resolve a URL or an asset name.
const dimension = z.number().int().min(1).max(1024)
export const imageSchema = z.strictObject({
  src: z.string().regex(/^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)[a-zA-Z0-9+/]*={0,2}$/),
  w: dimension, h: dimension,
})

const maxTitle = 4096
const text = z.string().max(maxTitle)
export const markdown = z.string().max(100000).regex(/\S/).refine(value => {
  const rows = value.split(/\r\n?|\n/)
  return rows.length <= 2000 && rows.every(row => row.length <= maxTitle)
}, 'Use up to 2000 Markdown rows of at most 4096 characters each')
export const label = z.string().max(1024)
const tags = z.array(z.string().trim().min(1).max(128)).max(100)
const hex = z.string().regex(/^#[a-fA-F0-9]{6}$/)
export const color = z.string().regex(/^(?:#[a-fA-F0-9]{6}|[0-7])$/)
const link = z.string().max(4096).regex(/^(?:https?:\/\/|mailto:)[^\s<>]+$/i).refine(value => {
  try {
    const url = new URL(value)
    return url.protocol === 'mailto:' ? url.pathname.includes('@') : !!url.hostname
  } catch { return false }
}, 'Use an absolute HTTP, HTTPS or mailto URL')
const icon = z.string().max(64).regex(/^(?:emoji:[^\s<>]+|lucide:[a-z][a-z0-9-]*)$/)
  .refine(value => safeName(value.slice(value.indexOf(':') + 1)))
const nonempty = (changes: object) => Object.keys(changes).length > 0

export const nodeChanges = z.strictObject({
  text: text.optional(),
  notes: z.string().max(100000).nullish(),
  notesFmt: z.literal('md').nullish(),
  link: link.nullish(),
  mapLink: z.strictObject({ mapId, nodeId: ref.optional() }).nullish(),
  done: z.boolean().nullish().describe('false creates an open task, true completes it. Clear both done and due to stop tracking.'),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isDueDate, 'Invalid calendar date').nullish(),
  checklist: z.array(z.strictObject({ text: label, done: z.boolean().optional() })).max(200).nullish(),
  tags: tags.nullish(),
  icon: icon.nullish().describe('For example lucide:star or emoji:🚀'),
  color: color.nullish(),
  shape: z.enum(['pill', 'rounded', 'rect', 'plain']).nullish(),
  side: z.enum(['left', 'right']).nullish(),
  sticky: z.boolean().nullish(),
  collapsed: z.boolean().optional(),
}).refine(nonempty, 'Provide at least one node field').describe('Omit unchanged fields. Use null to clear optional fields. Lists replace existing lists.')

export const mapChanges = z.strictObject({
  title: text.trim().min(1).optional().describe('Also sets the central idea'),
  starred: z.boolean().optional(),
  tags: tags.optional(),
  layout: z.enum(['mindmap', 'right', 'left', 'down', 'up', 'radial']).optional(),
  edge: z.enum(['curve', 'elbow', 'straight']).optional(),
  themeId: z.enum(THEMES.map(t => t.id)).optional().describe('Selecting a built-in theme clears the custom palette'),
  customTheme: z.array(hex).length(8).nullish(),
  bg: z.enum(['dots', 'grid', 'none']).optional(),
  font: z.enum(['inter', 'vazirmatn', 'serif', 'mono']).optional(),
  dir: z.enum(['ltr', 'rtl']).optional(),
}).refine(nonempty, 'Provide at least one map field')

export const relationFields = {
  label: label.optional(),
  arrow: z.enum(['end', 'both', 'none']).optional(),
  dash: z.enum(['dashed', 'solid', 'dotted']).optional(),
}
const members = z.array(ref).min(2).max(500)

const operation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), parentId: ref.optional(), text, index, as }).describe('New child of parentId (default $root). Use update with $alias for more fields.'),
  z.strictObject({ op: z.literal('appendMarkdown'), parentId: ref.optional(), markdown, as })
    .describe('Append Markdown below parentId (default $root). Up to 2000 rows of 4096 characters each. Supports headings, lists, tasks, links and > notes. as names the first new child.'),
  z.strictObject({ op: z.literal('update'), id: ref, changes: nodeChanges }),
  z.strictObject({ op: z.literal('move'), id: ref, parentId: ref, index }).describe('Move a branch, including a floating branch, under parentId.'),
  z.strictObject({ op: z.literal('reorder'), id: ref, delta: z.literal([-1, 1]) }),
  z.strictObject({ op: z.enum(['indent', 'outdent']), id: ref }),
  z.strictObject({ op: z.literal('duplicate'), id: ref, as }).describe('Duplicate an attached branch as its next sibling.'),
  z.strictObject({ op: z.literal('remove'), id: ref }).describe('Remove a node and all of its descendants. The central idea cannot be removed.'),
  z.strictObject({ op: z.literal('addFloat'), text, ...position, sticky: z.boolean().optional(), as }),
  z.strictObject({ op: z.literal('float'), id: ref, ...position }).describe('Detach a branch or reposition a floating branch.'),
  z.strictObject({ op: z.literal('collapseToLevel'), level: z.number().int().nonnegative().nullable() }).describe('0 shows only the central idea. null expands all branches.'),
  z.strictObject({ op: z.literal('relation'), from: ref, to: ref, ...relationFields, as }),
  z.strictObject({ op: z.literal('updateRelation'), id: ref, ...relationFields }),
  z.strictObject({ op: z.literal('group'), ids: members, label: label.optional(), color: color.optional(), as }).describe('Group sibling nodes.'),
  z.strictObject({ op: z.literal('updateGroup'), id: ref, label: label.optional(), color: color.nullish() }),
  z.strictObject({ op: z.literal('summary'), ids: members, label, as }).describe('Bracket consecutive siblings.'),
  z.strictObject({ op: z.literal('updateSummary'), id: ref, label }),
  z.strictObject({ op: z.enum(['removeRelation', 'removeGroup', 'removeSummary']), id: ref }),
  z.strictObject({ op: z.literal('map'), changes: mapChanges }),
])

export const editSchema = z.strictObject({
  mapId,
  expectedRevision: z.string().max(256).optional(),
  operations: z.array(operation).min(1).max(200)
    .describe('Applied in order in one undo step. Limit 5000 new nodes per batch, counting each non-empty Markdown row and every copied descendant. Copies share a limit of 8 million serialized characters. Use $root for the central idea. Set as to a unique name such as plan to reference its ID as $plan later in the batch.'),
})
export type EditOperations = z.infer<typeof editSchema>['operations']
