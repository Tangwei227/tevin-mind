import { revealPath } from '../core/search'
import { isAncestor, setNodeImage } from '../core/tree'
import type { PluginContext } from '../plugins/types'
import { activeFocus, enterFocus, exitFocus, redo, select, selectRange, setSaveState, undo, useDoc } from '../state/doc'
import { nextStep, prevStep, startPresentation, stopPresentation, usePresent } from '../state/present'
import { saveAsTemplate } from '../state/templates'
import { ui } from '../state/ui'
import { centerOnBox, useView, visibleCenterX, zoomAt } from '../state/view'
import { buildCommands, fitCurrent } from '../ui/commands'
import { applyEdits } from './edit'
import { verifyImage } from './import'
import { checkIdle, createMap, listTemplates, manageMap, showMap } from './library'
import { checkSession, exportMap, find, listMaps, loadMap, readMap, revision, status, type Access } from './read'
import { toolName, tools, type Input, type ToolName } from './tools'

// Only synchronous, editor-local actions. Never expose plugin callbacks, the shell,
// settings, clipboard, credential stores, network requests or native IPC by name.
const allowed = new Set([
  'selall', 'root', 'focus', 'collapse', 'fit', 'zoom100', 'zin', 'zout',
  'outline', 'inspector', 'expand-all', 'collapse-1', 'collapse-2',
  'fit-sel', 'theme-mode', 'clear-tags', 'dir-rtl', 'dir-ltr',
])
function commands() {
  return buildCommands(false).filter(c => allowed.has(c.id) || /^(layout|edge|theme|bg)-[a-z0-9]+$/.test(c.id))
}

function editable(ctx: PluginContext, args: {mapId: string; expectedRevision?: string}) {
  const doc = ctx.docs.current()
  if (!doc || doc.meta.id !== args.mapId) throw new Error('Open the target map first. Check mindroot_status for the active mapId.')
  if (args.expectedRevision !== undefined && revision(doc) !== args.expectedRevision) {
    throw new Error('Stale revision. Re-read the map before editing.')
  }
  checkIdle()
  return doc
}

async function afterEdit(ctx: PluginContext, changed: boolean) {
  const edited = ctx.docs.current()!
  await ctx.docs.flush()
  const { saveState, doc } = useDoc.getState()
  return { changed, mapId: edited.meta.id, revision: revision(edited), saveState,
    selection: doc === edited ? ctx.docs.selection() : undefined,
    warning: saveState === 'error' ? 'Changes applied in memory. Save failed. Do not repeat the edit.' :
      doc !== edited ? 'The active map changed during save. Re-read before editing.' : undefined }
}

function selectNodes(ctx: PluginContext, args: Input<'mindroot_select'>) {
  const doc = editable(ctx, args)
  const ids = [...new Set(args.ids)]
  if (ids.some(id => !Object.hasOwn(doc.nodes, id))) throw new Error('Unknown node ID.')
  if (args.mode === 'range' && ids.length !== 1) throw new Error('Range needs one endpoint and uses the current anchor.')
  const state = useDoc.getState()
  if (ids.some(id => !state.layout?.boxes[id])) {
    const focus = activeFocus(state)
    const leave = focus && ids.some(id => id !== focus && !isAncestor(doc, focus, id))
    if (leave) exitFocus()
    ctx.docs.edit('Reveal nodes', d => {
      for (const id of ids) revealPath(d, id)
      // The focused branch may itself be inside a collapsed branch.
      if (leave && args.mode && args.mode !== 'replace') revealPath(d, focus)
    })
    if (leave && args.mode && args.mode !== 'replace') {
      select(state.selection)
      useDoc.setState({ rangeAnchor: state.rangeAnchor })
    }
  }
  if (args.mode === 'range') selectRange(ids[0])
  else {
    const selected = new Set(args.mode === 'add' || args.mode === 'toggle' ? ctx.docs.selection() : [])
    for (const id of ids) {
      if (args.mode === 'toggle' && selected.has(id)) selected.delete(id)
      else selected.add(id)
    }
    select([...selected])
  }
  const last = ctx.docs.selection().at(-1)
  const box = last && useDoc.getState().layout?.boxes[last]
  if (args.center && box) centerOnBox(box)
}

function view(ctx: PluginContext, args: Input<'mindroot_view'>) {
  const doc = editable(ctx, args)
  if (args.focus && !Object.hasOwn(doc.nodes, args.focus)) throw new Error('Unknown focus node.')
  if (args.presentation === 'next' || args.presentation === 'previous') {
    if (!usePresent.getState().active) throw new Error('Start presenting first.')
    if (args.presentation === 'next') nextStep()
    else prevStep()
  } else if (args.presentation === 'stop') stopPresentation()
  else if (args.presentation && !startPresentation(args.presentation)) throw new Error('The map has no presentation steps.')
  if (args.outline !== undefined) ui.setOutline(args.outline)
  if (args.inspector !== undefined) ui.setInspector(args.inspector)
  if (args.tool) ui.setCanvasTool(args.tool)
  if (args.tags) ui.setTagFilter(args.tags)
  if (args.focus !== undefined) {
    if (!args.focus || args.focus === doc.root) exitFocus()
    else enterFocus(args.focus)
    fitCurrent(false)
  }
  if (args.zoom) zoomAt(args.zoom / useView.getState().k, visibleCenterX(), useView.getState().h / 2)
}

type Handler<N extends ToolName> = (args: Input<N>, access: Access, ctx: PluginContext) => unknown
const handlers: { [N in ToolName]: Handler<N> } = {
  mindroot_status: (_, access) => status(access),
  mindroot_list_maps: listMaps,
  mindroot_read_map: readMap,
  mindroot_search: (args, access) => find(args, access, false),
  mindroot_tasks: (args, access) => find(args, access, true),
  mindroot_get_image: async ({ mapId, nodeId }, access) => {
    const doc = await loadMap(access, mapId)
    const src = doc.nodes[nodeId]?.image?.src
    const prefix = src?.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,/)
    if (!src || !prefix) throw new Error('No embedded image on this node.')
    return { mimeType: prefix[1], data: src.slice(prefix[0].length) }
  },
  mindroot_set_image: async (args, access, ctx) => {
    const doc = editable(ctx, args)
    if (!Object.hasOwn(doc.nodes, args.nodeId)) throw new Error('Unknown node ID.')
    if (args.image) {
      await verifyImage(args.image)
      checkSession(access)
      if (editable(ctx, args) !== doc) throw new Error('The map changed while decoding the image. Re-read it first.')
    }
    const changed = ctx.docs.edit('MCP', draft => setNodeImage(draft, args.nodeId, args.image ?? undefined))
    return afterEdit(ctx, changed)
  },
  mindroot_export: exportMap,
  mindroot_list_templates: listTemplates,
  mindroot_save_template: async (args, _, ctx) => {
    editable(ctx, args)
    return { templateId: await saveAsTemplate(args.name) }
  },
  mindroot_create_map: (args, access, ctx) => createMap(ctx, access, args),
  mindroot_import: (args, access, ctx) => createMap(ctx, access, args),
  mindroot_open_map: (args, access, ctx) => showMap(ctx, access, args.mapId),
  mindroot_manage_map: (args, access, ctx) => manageMap(ctx, access, args),
  mindroot_edit: async (args, _, ctx) => {
    editable(ctx, args)
    let result: ReturnType<typeof applyEdits>
    const changed = ctx.docs.edit('MCP', draft => { result = applyEdits(draft, args.operations) })
    return { ...result!, ...await afterEdit(ctx, changed) }
  },
  mindroot_history: async (args, _, ctx) => {
    const before = editable(ctx, args)
    if (args.action === 'undo') undo()
    if (args.action === 'redo') redo()
    if (args.action === 'save' && useDoc.getState().saveState === 'error') setSaveState('dirty')
    return afterEdit(ctx, ctx.docs.current() !== before)
  },
  mindroot_select: (args, access, ctx) => {
    selectNodes(ctx, args)
    return status(access)
  },
  mindroot_view: (args, access, ctx) => {
    view(ctx, args)
    return status(access)
  },
  mindroot_list_commands: () => ({ items: commands().map(({ id, title, group, hint }) => ({ id, title, group, hint })) }),
  mindroot_run_command: async (args, access, ctx) => {
    const before = editable(ctx, args)
    const command = commands().find(c => c.id === args.command)
    if (!command) throw new Error('Unsupported command. See mindroot_list_commands.')
    command.run()
    if (ctx.docs.current() !== before) await ctx.docs.flush()
    return status(access)
  },
}

export async function dispatchAgent(ctx: PluginContext, access: Access, name: string, input: Record<string, unknown>) {
  checkSession(access)
  const key = toolName(name)
  const spec = tools[key]
  if (!access.write && spec.access === 'write') throw new Error('Read-only connection. Enable edits in Mindroot settings.')
  if (!access.library && spec.library) throw new Error('Only the current map is shared. Enable library access in Mindroot settings.')
  const args = spec.input.parse(input)
  const run = handlers[key] as Handler<typeof key>
  const result = await run(args, access, ctx)
  checkSession(access)
  return result
}
