import { z } from 'zod'
import { editSchema, id, imageSchema, mapId, markdown } from './editSchema'

// Shared by the stdio process and the app. Neither side trusts incoming arguments.
const target = { mapId: mapId.optional().describe('Defaults to the open map.') }
const page = { offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(500).optional() }
const revision = z.string().max(256).optional().describe('Use the revision returned by read_map to reject stale changes.')
const title = z.string().trim().min(1).max(500)
const define = <T extends z.ZodObject>(description: string, input: T, access: 'read' | 'write', library = false) =>
  ({ description, input, access, library })

export const tools = {
  mindroot_status: define('Get bridge status, permission scope, active map ID, revision, selection, view, save and undo state. Start here.', z.strictObject({}), 'read'),
  mindroot_list_maps: define('List local maps with metadata. Filter by title, indexed text, tag, favourite or trash. Requires library access.',
    z.strictObject({ ...page, query: z.string().max(500).optional(), tag: z.string().max(128).optional(), starred: z.boolean().optional(), trashed: z.boolean().optional() }), 'read', true),
  mindroot_read_map: define('Read a whole map or branch in outline order, including collapsed nodes. Returns up to 100 nodes by default, with stable IDs, notes, tasks, style and revision. Use nextOffset to continue.',
    z.strictObject({ ...target, ...page, nodeId: id.optional(), selectionOnly: z.boolean().optional() }), 'read'),
  mindroot_search: define('Find text in titles, notes and checklists, or filter nodes by tag. Set allMaps to search the library.',
    z.strictObject({ ...target, ...page, query: z.string().trim().min(1).max(500).optional(), tag: z.string().max(128).optional(), allMaps: z.boolean().optional() }), 'read'),
  mindroot_tasks: define('List tasks, due dates and checklist progress. Set allMaps to include all non-trashed maps.',
    z.strictObject({ ...target, ...page, allMaps: z.boolean().optional(), done: z.boolean().optional(), dueBy: z.iso.date().optional() }), 'read'),
  mindroot_open_map: define('Open a saved map in the live editor. Flush previous edits first and wait for the new map to load.',
    z.strictObject({ mapId }), 'write', true),
  mindroot_create_map: define('Create a map by title, template ID or Markdown outline. Markdown supports headings, indented lists, tasks, links and quoted notes. Opens by default.',
    z.strictObject({ title: title.optional(), markdown: markdown.optional(), templateId: id.optional(), open: z.boolean().optional() }), 'write', true),
  mindroot_import: define('Import inline file contents as a NEW map. Use md, opml, mm (FreeMind), canvas (Obsidian) or Mindroot json. Up to 5000 nodes, 128 levels. No file paths, attachments or external images.',
    z.strictObject({ format: z.enum(['md', 'opml', 'mm', 'canvas', 'json']), content: z.string().min(1).max(700000), open: z.boolean().optional() }), 'write', true),
  mindroot_manage_map: define('Duplicate, move a closed map to trash, or restore it. Trashing requires its exact current title in confirmTitle. No permanent deletion.',
    z.strictObject({ mapId, action: z.enum(['duplicate', 'trash', 'restore']), confirmTitle: title.optional() }), 'write', true),
  mindroot_edit: define('Edit the OPEN map with an atomic batch, one undo step. Specify mapId, prefer expectedRevision. References use IDs, $root or $alias. Set nullable fields to null to clear. remove deletes the subtree.', editSchema, 'write'),
  mindroot_history: define('Undo, redo, or save the open map. Changes are also autosaved.', z.strictObject({ mapId, expectedRevision: revision, action: z.enum(['undo', 'redo', 'save']) }), 'write'),
  mindroot_select: define('Select node IDs in the open editor. Reveals collapsed ancestors. An empty array clears selection in replace mode. range takes one endpoint like Shift-click.',
    z.strictObject({ mapId, ids: z.array(id).max(500), mode: z.enum(['replace', 'add', 'toggle', 'range']).optional(), center: z.boolean().optional() }), 'write'),
  mindroot_view: define('Control the live canvas, sidebar visibility, tag filter, branch focus (null to leave), zoom (1 = 100%) and presentation.',
    z.strictObject({ mapId, outline: z.boolean().optional(), inspector: z.boolean().optional(), tool: z.enum(['pan','select']).optional(),
      tags: z.array(z.string().max(128)).max(100).optional(), focus: id.nullish(), zoom: z.number().min(0.1).max(3).optional(),
      presentation: z.enum(['node','branch','next','previous','stop']).optional() }), 'write'),
  mindroot_list_commands: define('Discover supported live editor commands including layout, theme, arrangement, zoom and shortcuts. Use the returned stable IDs.',
    z.strictObject({}), 'read'),
  mindroot_run_command: define('Execute an allowed editor command on the open map or selection. Use list_commands first. No arbitrary plugins, network, files or shell.',
    z.strictObject({ mapId, command: z.string().min(1).max(80), expectedRevision: revision }), 'write'),
  mindroot_list_templates: define('List built-in and personal templates for create_map.', z.strictObject({}), 'read', true),
  mindroot_save_template: define('Save the open map as a reusable local template.', z.strictObject({ mapId, name: title.optional() }), 'write', true),
  mindroot_get_image: define('Read the image on one node as an MCP image. See read_map for node IDs and image dimensions.',
    z.strictObject({ ...target, nodeId: id }), 'read'),
  mindroot_set_image: define('Attach or replace a node image in one undo step. Provide an inline PNG or JPEG data URL in src with actual pixel dimensions w and h (up to 1024 each). Use null to remove it.',
    z.strictObject({ mapId, expectedRevision: revision, nodeId: id, image: imageSchema.nullable() }), 'write'),
  mindroot_export: define('Export a map directly as Markdown, OPML, JSON, SVG, HTML, PNG image or PDF. Returns content to the client without writing arbitrary files.',
    z.strictObject({ ...target, format: z.enum(['md','opml','json','svg','html','png','pdf']), dark: z.boolean().optional(), transparent: z.boolean().optional(), scale: z.union([z.literal(1),z.literal(2),z.literal(3)]).optional() }), 'read'),
}

export type ToolName = keyof typeof tools
export type Input<N extends ToolName> = z.infer<(typeof tools)[N]['input']>
export function toolName(name: string): ToolName {
  if (!Object.hasOwn(tools, name)) throw new Error('Unknown Mindroot tool')
  return name as ToolName
}
