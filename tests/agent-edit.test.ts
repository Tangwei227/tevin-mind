import { produce } from 'immer'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { applyEdits, editSchema } from '../src/agent/edit'
import { sanitizeDoc } from '../src/core/outline'
import { addChild, createDoc } from '../src/core/tree'
import type { MapDoc } from '../src/core/types'
import { closeDoc, commit, openDoc, redo, undo, useDoc } from '../src/state/doc'

function run(doc: MapDoc, ops: unknown[]) {
  const { operations } = editSchema.parse({ mapId: doc.meta.id, operations: ops })
  let result!: ReturnType<typeof applyEdits>
  const next = produce(doc, draft => { result = applyEdits(draft, operations) })
  return { doc: next, ...result }
}

describe('Agent edit operations', () => {
  afterEach(closeDoc)

  it('publishes JSON Schema and rejects invalid fields before running any operation', () => {
    const schema = z.toJSONSchema(editSchema, { io: 'input' })
    expect(schema.properties).toHaveProperty('operations')
    const valid = { op: 'add', text: 'x' }
    const update = (changes: object) => ({ op: 'update', id: '$root', changes })
    for (const operations of [
      [], Array(201).fill(valid), [{ op: 'appendMarkdown', markdown: 'a'.repeat(100001) }],
      [{ op: 'appendMarkdown', markdown: 'a'.repeat(4097) }], [{ op: 'appendMarkdown', markdown: '- a\n'.repeat(2001) }], [{ ...valid, as: 'root' }], [{ ...valid, as: 'constructor' }],
      [{ op: 'remove', id: '__proto__' }], [{ op: 'map', changes: { themeId: 'custom' } }],
      [update({ parentId: 'new' })], [update({ done: 'false' })], [update({ due: '2026-02-29' })],
      [update({ color: 'red' })], [update({ icon: 'lucide:constructor' })], [update({ mapLink: { mapId: '../bad' } })],
      [update({ link: 'javascript:alert(1)' })], [update({ link: 'file:///tmp/doc' })], [update({ link: 'https://' })],
    ]) {
      expect(editSchema.safeParse({ mapId: 'demo', operations }).success).toBe(false)
    }
  })

  it('resolves aliases in order, updates style and metadata, and clears nullable fields', () => {
    const initial = createDoc('Root')
    initial.customTheme = Array(8).fill('#fafafa')
    const { doc, created, ids } = run(initial, [
      { op: 'map', changes: { title: '新版导图', layout: 'right', edge: 'elbow', themeId: 'minimal', bg: 'none', font: 'mono', dir: 'rtl', starred: true, tags: ['排期'] } },
      { op: 'add', text: 'Plan', as: 'plan' },
      { op: 'add', parentId: '$plan', text: 'Draft', as: 'draft' },
      { op: 'update', id: '$plan', changes: { side: 'left', collapsed: true, color: '#22ffbb', icon: 'lucide:star', shape: 'pill' } },
      { op: 'update', id: '$draft', changes: {
        done: false, due: '2028-02-29', notes: '**description**', notesFmt: 'md', tags: ['#Work', 'work', 'Next step'],
        link: 'https://example.com', mapLink: { mapId: initial.meta.id, nodeId: '$plan' }, checklist: [{ text: 'Task' }],
      } },
    ])
    expect(ids).toEqual([created.plan, created.draft])
    expect(doc.meta).toMatchObject({ title: '新版导图', starred: true, tags: ['排期'], nodeCount: 3 })
    expect(doc).toMatchObject({ layout: 'right', edge: 'elbow', themeId: 'minimal', bg: 'none', font: 'mono', dir: 'rtl' })
    expect(doc.customTheme).toBeUndefined()
    expect(doc.nodes[created.plan]).toMatchObject({ side: 'left', collapsed: true, color: '#22ffbb', icon: 'lucide:star', shape: 'pill' })
    expect(doc.nodes[created.draft]).toMatchObject({
      done: false, due: '2028-02-29', notes: '**description**', notesFmt: 'md', tags: ['work', 'next-step'],
      link: 'https://example.com', mapLink: { mapId: initial.meta.id, nodeId: created.plan }, checklist: [{ text: 'Task', done: false }],
    })
    const cleared = run(doc, [
      { op: 'update', id: created.draft, changes: {
        text: 'Updated', done: null, due: null, notes: null, notesFmt: null, checklist: null, tags: null, link: null, mapLink: null,
      } },
      { op: 'collapseToLevel', level: null },
    ]).doc
    expect(cleared.nodes[created.draft]).toEqual({ id: created.draft, parentId: created.plan, children: [], text: 'Updated' })
    expect(cleared.nodes[created.plan].collapsed).toBeUndefined()
  })

  it('uses final child positions, reattaches floating nodes and keeps ordered summaries valid after moves', () => {
    const { doc, created } = run(createDoc('Root'), [
      { op: 'add', text: 'A', as: 'a' }, { op: 'add', text: 'B', as: 'b' }, { op: 'add', text: 'C', as: 'c' },
      { op: 'summary', ids: ['$a', '$b'], label: 'A,B', as: 'bracket' },
      { op: 'move', id: '$a', parentId: '$root' },
      { op: 'addFloat', text: 'D', x: 4, y: 5, sticky: true, as: 'd' },
      { op: 'move', id: '$d', parentId: '$root', index: 1 },
      { op: 'reorder', id: '$d', delta: 1 }, { op: 'indent', id: '$d' }, { op: 'outdent', id: '$d' },
      { op: 'float', id: '$c', x: 27, y: 11 }, { op: 'float', id: '$c', x: 90, y: -32 },
    ])
    expect(doc.nodes[doc.root].children).toEqual([created.b, created.d, created.a])
    expect(doc.nodes[created.d].pos).toBeUndefined()
    expect(doc.nodes[created.d].sticky).toBe(true)
    expect(doc.nodes[created.c]).toMatchObject({ parentId: null, pos: { x: 90, y: -32 } })
    expect(sanitizeDoc(doc).summaries).toMatchObject([{ id: created.bracket, from: created.b, to: created.a }])
  })

  it('can edit and remove relations, groups and brackets independently from their nodes', () => {
    const { doc, created } = run(createDoc('Root'), [
      { op: 'add', text: 'A', as: 'a' }, { op: 'add', text: 'B', as: 'b' },
      { op: 'group', ids: ['$a', '$b'], label: 'Team', as: 'team' },
      { op: 'updateGroup', id: '$team', label: 'Drafts', color: '3' },
      { op: 'relation', from: '$a', to: '$b', arrow: 'both', as: 'link' },
      { op: 'updateRelation', id: '$link', dash: 'solid', label: 'next' },
      { op: 'summary', ids: ['$b', '$a'], label: 'Start', as: 'bracket' },
      { op: 'updateSummary', id: '$bracket', label: 'Finish' },
    ])
    expect(doc.groups).toMatchObject([{ label: 'Drafts', color: '3' }])
    expect(doc.relations).toMatchObject([{ arrow: 'both', label: 'next', dash: 'solid' }])
    expect(doc.summaries).toMatchObject([{ from: created.a, to: created.b, label: 'Finish' }])
    const next = run(doc, [
      { op: 'removeRelation', id: created.link }, { op: 'removeSummary', id: created.bracket },
      { op: 'removeGroup', id: created.team }, { op: 'remove', id: created.b },
    ]).doc
    expect(next.groups).toBeUndefined()
    expect(next.summaries).toBeUndefined()
    expect(next.relations).toEqual([])
    expect(next.nodes[next.root].children).toEqual([created.a])
  })

  it('duplicates an entire collapsed branch with independent tasks, checklists and tags', () => {
    const initial = createDoc('Root')
    const a = addChild(initial, initial.root, 'A')
    const b = addChild(initial, a, 'B')
    initial.nodes[b].checklist = [{ id: 'old', text: 'Task', done: false }]
    const { doc, created } = run(initial, [
      { op: 'update', id: a, changes: { collapsed: true, done: false, tags: ['work'] } },
      { op: 'duplicate', id: a, as: 'copy' },
      { op: 'update', id: '$copy', changes: { done: true } },
    ])
    expect(doc.nodes[a].done).toBe(false)
    const copy = doc.nodes[created.copy]
    expect(copy).toMatchObject({ done: true, collapsed: true, tags: ['work'] })
    expect(copy.children[0]).not.toEqual(b)
    expect(doc.nodes[copy.children[0]].checklist![0].id).not.toEqual('old')
  })

  it('appends Markdown under an existing branch, returning new top-level IDs and a usable alias', () => {
    const { doc, created, ids } = run(createDoc('Root'), [
      { op: 'add', text: 'Keep me', as: 'parent' },
      { op: 'appendMarkdown', parentId: '$parent', markdown: '- [] Draft\n  > Notes\n  - [Web](https://example.org)\n- [x] Publish', as: 'draft' },
      { op: 'update', id: '$draft', changes: { tags: ['Todo'] } },
    ])
    const parent = doc.nodes[created.parent]
    expect(parent.text).toBe('Keep me')
    expect(parent.children).toEqual(ids.slice(1))
    const draft = doc.nodes[created.draft]
    expect(draft).toMatchObject({ text: 'Draft', done: false, notes: 'Notes', tags: ['todo'] })
    expect(doc.nodes[draft.children[0]].link).toBe('https://example.org')
    expect(doc.nodes[parent.children[1]]).toMatchObject({ text: 'Publish', done: true })
  })

  it('bounds growth across operations even when copying and nesting previously duplicated subtrees', () => {
    const initial = createDoc('Root')
    const branch = addChild(initial, initial.root, 'Branch')
    const double = Array.from({ length: 14 }, (_, i) => [
      { op: 'duplicate', id: branch, as: 'copy' + i },
      { op: 'move', id: '$copy' + i, parentId: branch },
    ]).flat()
    expect(() => run(initial, double)).toThrow('more than 5000 nodes')
    expect(initial.nodes[branch].children).toEqual([])
  })

  it('enforces aggregate quotas for multiple Markdown inserts and repeated copies of a large node', () => {
    const initial = createDoc('Root')
    const branch = addChild(initial, initial.root, 'Branch')
    initial.nodes[branch].notes = 'x'.repeat(100000)
    const append = { op: 'appendMarkdown', markdown: '- item\n'.repeat(1700) }
    expect(() => run(initial, [append, append, append])).toThrow('Operation 3 (appendMarkdown)')
    expect(() => run(initial, Array(81).fill({ op: 'duplicate', id: branch }))).toThrow('copy too much data')
    expect(initial.nodes[initial.root].children).toEqual([branch])
  })

  it('rolls failed batches back entirely and records a successful batch as one undo step', () => {
    const initial = createDoc('Root')
    openDoc(initial)
    const runBatch = (...tail: unknown[]) => {
      const { operations } = editSchema.parse({ mapId: initial.meta.id, operations: [
        { op: 'add', text: 'A', as: 'a' }, { op: 'add', parentId: '$a', text: 'B', as: 'b' }, ...tail,
      ] })
      commit(draft => { applyEdits(draft, operations) })
    }
    for (const invalid of [
      { op: 'move', id: '$a', parentId: '$b' }, { op: 'remove', id: '$root' }, { op: 'float', id: '$root', x: 1, y: 1 },
      { op: 'group', ids: ['$a', '$b'] }, { op: 'add', text: 'Again', as: 'a' }, { op: 'remove', id: '$missing' },
    ]) {
      expect(() => runBatch(invalid)).toThrow(/Operation 3/)
      expect(useDoc.getState().doc).toBe(initial)
      expect(useDoc.getState().past).toHaveLength(0)
    }
    runBatch()
    expect(useDoc.getState().past).toHaveLength(1)
    undo()
    expect(useDoc.getState().doc).toBe(initial)
    redo()
    expect(useDoc.getState().doc!.meta.nodeCount).toBe(3)
  })
})
