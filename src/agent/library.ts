import { uid } from '../core/ids'
import { docFromOutline, parseOutline } from '../core/outline'
import { parseOutlineRow, setOutlineRow } from '../core/outlineEdit'
import { docFromTemplate, templateDoc } from '../core/templates'
import { builtinTemplates } from '../core/templates.zh'
import { createDoc, plainTitle } from '../core/tree'
import type { MapDoc } from '../core/types'
import { getLanguage } from '../i18n'
import { prepareForSave, store } from '../io/storage'
import type { PluginContext } from '../plugins/types'
import { useDoc } from '../state/doc'
import { openMap } from '../state/links'
import { usePresent } from '../state/present'
import { refreshTemplates, useTemplates } from '../state/templates'
import { useUi } from '../state/ui'
import { markdown } from './editSchema'
import { importFile, validateImport } from './import'
import { checkSession, status, type Access } from './read'
import type { Input } from './tools'

export function checkIdle() {
  const { editingId } = useDoc.getState()
  if (editingId || document.activeElement?.matches('input[data-row], textarea, .map-title, .canvas input, .inspector-panel input, [contenteditable="true"]')) {
    throw new Error('Finish the current text edit in Mindroot first.')
  }
}

export async function flushBeforeSwitch(ctx: PluginContext, access: Access) {
  checkIdle()
  const previous = ctx.docs.current()
  await ctx.docs.flush()
  checkSession(access)
  checkIdle()
  const { saveState } = useDoc.getState()
  if (ctx.docs.current() !== previous || ['dirty', 'error', 'saving'].includes(saveState)) {
    throw new Error('The current map changed or is not saved. Check it before switching maps.')
  }
  if (usePresent.getState().active) throw new Error('Stop presenting before switching maps.')
}

export async function showMap(ctx: PluginContext, access: Access, id: string) {
  if (ctx.docs.openId() === id) return status(access)
  const doc = await store.load(id)
  if (!doc || doc.meta.trashedAt) throw new Error('Map not found or in trash.')
  await flushBeforeSwitch(ctx, access)
  await new Promise<void>((resolve, reject) => {
    const off = useDoc.subscribe(({ doc }) => {
      if (doc?.meta.id === id) {
        clearTimeout(timer)
        off()
        resolve()
      }
    })
    const timer = setTimeout(() => {
      off()
      reject(new Error('Could not open the map. Check the editor before retrying.'))
    }, 8000)
    openMap(id)
  })
  return status(access)
}

export async function listTemplates() {
  await refreshTemplates()
  return { items: [
    ...builtinTemplates(getLanguage()).map(({id, name}) => ({ id, name, builtIn: true })),
    ...useTemplates.getState().items.map(({id, name}) => ({ id, name, builtIn: false })),
  ] }
}

function fromMarkdown(text: string, title?: string) {
  const forest = parseOutline(markdown.parse(text), { tasksAsNodes: true })
  if (!forest.length) throw new Error('Empty Markdown outline.')
  const doc = docFromOutline(title ? [{ text: title, children: forest }] : forest)
  for (const node of Object.values(doc.nodes)) {
    if (!node.link && (!title || node.id !== doc.root)) setOutlineRow(node, parseOutlineRow(node.text))
  }
  validateImport(doc)
  return doc
}

async function buildNew(args: Input<'mindroot_create_map'> | Input<'mindroot_import'>): Promise<MapDoc> {
  if ('content' in args) {
    if (args.format === 'md') return fromMarkdown(args.content)
    return importFile(args.format, args.content)
  }
  if (args.markdown && args.templateId) throw new Error('Choose either markdown or templateId.')
  if (args.markdown) return fromMarkdown(args.markdown, args.title)
  if (args.templateId) {
    const builtin = builtinTemplates(getLanguage()).find(t => t.id === args.templateId)
    if (builtin) {
      const doc = docFromTemplate(builtin)
      if (args.title) doc.nodes[doc.root].text = args.title
      return doc
    }
    await refreshTemplates()
    const tpl = useTemplates.getState().items.find(t => t.id === args.templateId)
    if (!tpl) throw new Error('Unknown template.')
    return templateDoc(tpl.doc, args.title ?? tpl.name)
  }
  if (!args.title) throw new Error('Provide title, markdown or templateId.')
  return createDoc(args.title)
}

export async function createMap(ctx: PluginContext, access: Access, args: Input<'mindroot_create_map'> | Input<'mindroot_import'>) {
  const doc = await buildNew(args)
  if (args.open !== false) await flushBeforeSwitch(ctx, access)
  checkSession(access)
  doc.meta.id = uid(12)
  await store.save(prepareForSave(doc))
  void ctx.library.refresh()
  const result = { mapId: doc.meta.id, root: doc.root, title: plainTitle(doc) }
  if (args.open === false) return result
  // The save already succeeded. Never report a failed creation if the user started typing meanwhile.
  try {
    const current = await showMap(ctx, access, doc.meta.id)
    return { ...result, opened: true, revision: current.map?.revision }
  } catch (e) {
    return { ...result, opened: false, warning: e instanceof Error ? e.message : 'Open the map manually.' }
  }
}

export async function manageMap(ctx: PluginContext, access: Access, { mapId, action, confirmTitle }: Input<'mindroot_manage_map'>) {
  const doc = ctx.docs.openId() === mapId ? ctx.docs.current() : await store.load(mapId)
  if (!doc) throw new Error('Map not found.')
  checkSession(access)
  if (action === 'duplicate') {
    const copy = templateDoc(doc, plainTitle(doc) + ' copy')
    await store.save(prepareForSave(copy))
    void ctx.library.refresh()
    return { mapId: copy.meta.id, root: copy.root, title: copy.meta.title }
  }
  const route = useUi.getState().route
  if (ctx.docs.openId() === mapId || (route.name === 'editor' && route.id === mapId)) {
    throw new Error('Open another map or return to the library before changing trash status.')
  }
  if (action === 'trash' && confirmTitle !== plainTitle(doc)) throw new Error('confirmTitle must match the map title exactly.')
  if (!!doc.meta.trashedAt !== (action === 'trash')) {
    doc.meta.trashedAt = action === 'trash' ? Date.now() : null
    doc.meta.updatedAt = Date.now()
    await store.save(prepareForSave(doc))
    void ctx.library.refresh()
  }
  return { mapId, trashed: !!doc.meta.trashedAt }
}
