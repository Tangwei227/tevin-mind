import { current, isDraft } from 'immer'
import { uid } from '../core/ids'
import { pasteOutlineRows } from '../core/outlineEdit'
import { setNodeTags } from '../core/tags'
import * as T from '../core/tree'
import type { MapDoc, MindNode } from '../core/types'
import type { EditOperations } from './editSchema'

export { editSchema } from './editSchema'

type Operation = EditOperations[number]
type Changes<K extends 'update' | 'map'> = Extract<Operation, { op: K }>['changes']

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function updateNode(doc: MapDoc, node: MindNode, patch: Changes<'update'>, resolveNode: (ref: string) => string) {
  const { id } = node
  if (patch.text !== undefined) T.setText(doc, id, patch.text)
  if (patch.color !== undefined) T.setNodeColor(doc, [id], patch.color ?? undefined)
  if (patch.shape !== undefined) T.setNodeShape(doc, [id], patch.shape ?? undefined)
  if (patch.icon !== undefined) T.setNodeIcon(doc, [id], patch.icon ?? undefined)
  if (patch.tags !== undefined) setNodeTags(doc, [id], patch.tags ?? [])
  if (patch.collapsed !== undefined) T.toggleCollapse(doc, id, patch.collapsed)
  if (patch.side) check(node.parentId === doc.root, 'Only a direct child of the central idea can choose a side')
  for (const key of ['side', 'notes', 'notesFmt', 'link', 'done', 'due', 'sticky'] as const) {
    const value = patch[key]
    if (value === null || (key === 'sticky' && value === false)) delete node[key]
    else if (value !== undefined) Object.assign(node, { [key]: value })
  }
  if (patch.checklist !== undefined) {
    delete node.checklist
    for (const item of patch.checklist ?? []) T.addChecklistItem(doc, id, item.text, item.done)
  }
  if (patch.mapLink === null) delete node.mapLink
  else if (patch.mapLink) {
    const { mapId, nodeId } = patch.mapLink
    check(!nodeId?.startsWith('$') || mapId === doc.meta.id, 'Aliases refer only to the current map')
    node.mapLink = nodeId ? { mapId, nodeId: mapId === doc.meta.id ? resolveNode(nodeId) : nodeId } : { mapId }
  }
}

function updateMap(doc: MapDoc, patch: Changes<'map'>) {
  if (patch.title !== undefined) T.setText(doc, doc.root, patch.title)
  if (patch.tags) doc.meta.tags = [...new Set(patch.tags)]
  if (patch.starred !== undefined) doc.meta.starred = patch.starred
  if (patch.layout) doc.layout = patch.layout
  if (patch.edge) doc.edge = patch.edge
  if (patch.bg) doc.bg = patch.bg
  if (patch.font) doc.font = patch.font
  if (patch.dir) doc.dir = patch.dir
  if (patch.themeId) doc.themeId = patch.themeId
  if (patch.customTheme) doc.customTheme = [...patch.customTheme]
  else if (patch.themeId || patch.customTheme === null) delete doc.customTheme
}

function move(doc: MapDoc, node: MindNode, parent: MindNode, index?: number) {
  const same = parent.id === node.parentId
  const last = parent.children.length - (same ? 1 : 0)
  const at = index ?? last
  check(at <= last, 'Child index out of bounds')
  if (!node.parentId) {
    check(T.attachFloat(doc, node.id, parent.id), 'Cannot attach this branch here')
    if (at === last) return
  }
  // moveNode accepts an insertion slot before removal. The MCP index is the final position.
  const slot = same && parent.children.indexOf(node.id) < at ? at + 1 : at
  check(T.moveNode(doc, node.id, parent.id, slot), 'Cannot move a branch into itself or its descendants')
  if (same) {
    for (const bracket of doc.summaries ?? []) {
      if (bracket.parentId === parent.id && parent.children.indexOf(bracket.from) > parent.children.indexOf(bracket.to)) {
        [bracket.from, bracket.to] = [bracket.to, bracket.from]
      }
    }
  }
}

/**
 * Run a validated batch inside one docs.edit / Immer recipe. Any failed precondition
 * throws before the draft is committed. Never call external services from this recipe.
 */
export function applyEdits(doc: MapDoc, operations: EditOperations): { created: Record<string, string>; ids: string[] } {
  const aliases = new Map<string, string>()
  const ids: string[] = []
  const created = (id: string, name?: string) => {
    if (name) {
      check(!aliases.has(name), 'Duplicate alias $' + name)
      aliases.set(name, id)
    }
    ids.push(id)
  }
  const resolve = (ref: string) => {
    if (ref === '$root') return doc.root
    if (!ref.startsWith('$')) return ref
    const id = aliases.get(ref.slice(1))
    check(id, 'Unknown alias ' + ref)
    return id
  }
  const nodeId = (ref: string) => {
    const id = resolve(ref)
    check(Object.hasOwn(doc.nodes, id), 'Unknown node ' + ref)
    return id
  }
  const find = <T extends { id: string }>(list: T[] | undefined, ref: string, kind: string) => {
    const id = resolve(ref)
    const item = list?.find(x => x.id === id)
    check(item, 'Unknown ' + kind + ' ' + ref)
    return item
  }

  // Keep all node fields (including tasks, tags and Markdown) when duplicating a branch.
  // A sequence of copies can grow exponentially even in a short batch.
  let nodesLeft = 5000
  const reserve = (count = 1) => {
    nodesLeft -= count
    check(nodesLeft >= 0, 'Batch would add more than 5000 nodes')
  }
  let copyCharsLeft = 8_000_000
  function copyBranch(source: MindNode, parentId: string, index?: number): string {
    reserve()
    const chars = source.text.length + (source.notes?.length ?? 0) + (source.image?.src?.length ?? 0)
    check(chars <= copyCharsLeft, 'Batch would copy too much data')
    const snapshot = isDraft(source) ? current(source) : source
    copyCharsLeft -= JSON.stringify(snapshot).length
    check(copyCharsLeft >= 0, 'Batch would copy too much data')
    const id = T.addChild(doc, parentId, source.text, index)
    for (const child of source.children) copyBranch(doc.nodes[child], id)
    const copy = structuredClone(snapshot)
    copy.id = id
    copy.parentId = parentId
    copy.children = doc.nodes[id].children
    for (const item of copy.checklist ?? []) item.id = uid(8)
    doc.nodes[id] = copy
    return id
  }

  function apply(op: Operation) {
    switch (op.op) {
      case 'add': {
        reserve()
        const parent = nodeId(op.parentId ?? '$root')
        check(op.index === undefined || op.index <= doc.nodes[parent].children.length, 'Child index out of bounds')
        created(T.addChild(doc, parent, op.text, op.index), op.as)
        break
      }
      case 'appendMarkdown': {
        const parent = doc.nodes[nodeId(op.parentId ?? '$root')]
        const start = parent.children.length
        // A non-empty line inserts at most one idea. Count before materializing the tree.
        reserve(op.markdown.split(/\r\n?|\n/).filter(line => line.trim()).length)
        pasteOutlineRows(doc, parent.id, op.markdown, false, doc.root)
        parent.children.slice(start).forEach((id, i) => created(id, i === 0 ? op.as : undefined))
        break
      }
      case 'update': updateNode(doc, doc.nodes[nodeId(op.id)], op.changes, nodeId); break
      case 'move': move(doc, doc.nodes[nodeId(op.id)], doc.nodes[nodeId(op.parentId)], op.index); break
      case 'reorder': check(T.reorderNode(doc, nodeId(op.id), op.delta), 'Cannot reorder past the end of the sibling list'); break
      case 'indent': check(T.indentNode(doc, nodeId(op.id)), 'Indent needs a previous sibling'); break
      case 'outdent': check(T.outdentNode(doc, nodeId(op.id)), 'Outdent needs a grandparent'); break
      case 'remove': {
        const id = nodeId(op.id)
        check(id !== doc.root, 'Cannot remove the central idea')
        T.removeNodes(doc, [id])
        break
      }
      case 'duplicate': {
        const n = doc.nodes[nodeId(op.id)]
        check(n.parentId, 'Only attached branches can be duplicated')
        created(copyBranch(n, n.parentId, doc.nodes[n.parentId].children.indexOf(n.id) + 1), op.as)
        break
      }
      case 'addFloat':
        reserve()
        created(T.addFloat(doc, op.x, op.y, op.text, op.sticky), op.as)
        break
      case 'float': {
        const id = nodeId(op.id)
        check(id !== doc.root, 'Cannot float the central idea')
        if (doc.nodes[id].parentId) T.floatNode(doc, id, op.x, op.y)
        else T.moveFloat(doc, id, op.x, op.y)
        break
      }
      case 'collapseToLevel': T.collapseToLevel(doc, op.level); break
      case 'relation': {
        check(T.addRelation(doc, nodeId(op.from), nodeId(op.to)), 'Self-link or duplicate relation')
        const id = doc.relations[doc.relations.length - 1].id
        T.updateRelation(doc, id, op)
        created(id, op.as)
        break
      }
      case 'updateRelation': T.updateRelation(doc, find(doc.relations, op.id, 'relation').id, op); break
      case 'removeRelation': T.removeRelation(doc, find(doc.relations, op.id, 'relation').id); break
      case 'group':
      case 'summary': {
        const members = op.ids.map(nodeId)
        check(new Set(members).size === members.length, 'Duplicate member')
        if (op.op === 'group') {
          const id = T.groupSiblings(doc, members, op.label)
          check(id, 'Groups require siblings')
          if (op.color) find(doc.groups, id, 'group').color = op.color
          created(id, op.as)
        } else {
          const id = T.summarize(doc, members, op.label)
          check(id, 'Summaries require consecutive siblings')
          created(id, op.as)
        }
        break
      }
      case 'updateGroup': {
        const group = find(doc.groups, op.id, 'group')
        if (op.label !== undefined) T.setGroupLabel(doc, group.id, op.label)
        if (op.color === null) delete group.color
        else if (op.color) group.color = op.color
        break
      }
      case 'removeGroup': T.ungroup(doc, find(doc.groups, op.id, 'group').id); break
      case 'updateSummary': T.setSummaryLabel(doc, find(doc.summaries, op.id, 'summary').id, op.label); break
      case 'removeSummary': T.removeSummary(doc, find(doc.summaries, op.id, 'summary').id); break
      case 'map': updateMap(doc, op.changes); break
    }
  }
  operations.forEach((op, i) => {
    try {
      apply(op)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Invalid edit'
      throw new Error(`Operation ${i + 1} (${op.op}): ${reason}`)
    }
  })
  T.syncMeta(doc)
  return { created: Object.fromEntries(aliases), ids }
}
