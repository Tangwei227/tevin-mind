import { afterEach, describe, expect, it, vi } from 'vitest'
import { importFile, verifyImage } from '../src/agent/import'
import { createMap } from '../src/agent/library'
import { tools } from '../src/agent/tools'
import { exportJson } from '../src/core/outline'
import { addChild, addFloat, createDoc } from '../src/core/tree'
import { store } from '../src/io/storage'
import type { PluginContext } from '../src/plugins/types'

const ctx = { library: { refresh: vi.fn() } } as unknown as PluginContext
const access = { write: true, library: true }
const read = (doc: unknown) => importFile('json', JSON.stringify(doc))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Agent map imports', () => {
  it('reimports normal Mindroot exports and discards derived caches and trash status', async () => {
    const doc = createDoc('计划')
    const a = addChild(doc, doc.root, '第一步')
    const b = addChild(doc, doc.root, '第二步')
    const c = addFloat(doc, 10, -20, '备注', true)
    Object.assign(doc.nodes[a], {
      tags: ['work'], due: '2028-02-29', done: false, link: 'https://example.org',
      notes: '**Hi**', notesFmt: 'md', icon: 'emoji:🚀', shape: 'pill', color: '2',
      checklist: [{ id: 'check', text: 'Review', done: false }], mapLink: { mapId: 'other', nodeId: 'foo' },
    })
    Object.assign(doc.meta, { search: 'fake', thumb: '<svg/>', trashedAt: 3 })
    doc.groups = [{ id: 'g', ids: [a, b], color: '#00ff11' }]
    doc.relations = [{ id: 'r', from: a, to: c, dash: 'dashed', arrow: 'both' }]
    doc.summaries = [{ id: 's', parentId: doc.root, from: a, to: b, label: '步骤' }]
    doc.customTheme = Array(8).fill('#123456')
    const imported = await importFile('json', exportJson(doc))
    expect(imported.meta.id).not.toBe(doc.meta.id)
    expect(imported.meta).toMatchObject({ nodeCount: 4, trashedAt: null })
    expect(imported.meta.thumb).toBeUndefined()
    expect(imported.meta.search).toBeUndefined()
    expect(imported).toMatchObject({ nodes: doc.nodes, groups: doc.groups, relations: doc.relations, summaries: doc.summaries, customTheme: doc.customTheme })
  })

  it('rejects untrusted references and malformed fields before writing or changing the open editor', async () => {
    const save = vi.spyOn(store, 'save').mockResolvedValue()
    const doc = createDoc()
    const root = doc.nodes[doc.root]
    const withNode = (changes: object) => ({ ...doc, nodes: { [doc.root]: { ...root, ...changes } } })
    const image = { w: 10, h: 10 }
    for (const bad of [
      { ...doc, extra: { records: ['forged record'] } }, { ...doc, other: true },
      { ...doc, layout: 'missing' }, { ...doc, meta: { ...doc.meta, tags: [3] } },
      { ...doc, nodes: { ...doc.nodes, ['__proto__']: root } },
      { ...doc, relations: [{ id: 'r', from: 'a', to: 'b', label: {} }] },
      withNode({ other: 'unknown' }), withNode({ ['__proto__']: {} }), withNode({ parentId: 'constructor' }),
      withNode({ attachments: [{ id: 'a', name: 'doc', mime: 'text/plain', asset: 'local.txt', size: 1 }] }),
      withNode({ image: { ...image, asset: 'local.png' } }),
      ...['file:///local.png', 'https://example.com/x.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,AAAAAAAA'].map(src => withNode({ image: { ...image, src } })),
      withNode({ link: 'javascript:alert(1)' }), withNode({ link: 'file:///etc' }),
      withNode({ mapLink: { mapId: '../other' } }), withNode({ mapLink: { mapId: 'safe', nodeId: '$alias' } }),
      withNode({ color: 'url(x)' }), withNode({ notes: {} }), withNode({ due: '2025-02-29' }),
      withNode({ checklist: [{ id: 'x', done: false, text: 1 }] }), withNode({ text: 'x'.repeat(4097) }),
    ]) {
      await expect(createMap(ctx, access, { format: 'json', content: JSON.stringify(bad) })).rejects.toThrow(/Invalid map/)
    }
    expect(save).not.toHaveBeenCalled()
  })

  it('verifies raster dimensions and releases the decoded image on both paths', async () => {
    const doc = createDoc()
    const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const close = vi.fn()
    const decode = vi.fn(async () => ({ width: 1, height: 1, close }))
    vi.stubGlobal('createImageBitmap', decode)
    const image = { src, w: 1, h: 1 }
    await expect(verifyImage({ ...image, src: 'https://example.org/file.png' })).rejects.toThrow(/PNG/)
    await expect(verifyImage({ ...image, w: 1025 })).rejects.toThrow(/1024/)
    await expect(verifyImage({ ...image, h: 2 })).rejects.toThrow(/dimensions/)
    expect(decode).not.toHaveBeenCalled()
    doc.nodes[doc.root].image = image
    expect((await read(doc)).nodes[doc.root].image).toEqual(image)
    decode.mockResolvedValueOnce({ width: 2, height: 1, close })
    await expect(read(doc)).rejects.toThrow(/dimensions/)
    expect(close).toHaveBeenCalledTimes(2)
    // Minimal JPEG markers for the header check. The browser decoder is stubbed.
    const jpeg = 'data:image/jpeg;base64,' + btoa(String.fromCharCode(
      0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 8, 8, 0, 1, 0, 1, 1,
    ))
    await expect(verifyImage({ ...image, src: jpeg })).resolves.toBeUndefined()
    await expect(verifyImage({ ...image, src: jpeg, w: 2 })).rejects.toThrow(/dimensions/)
    expect(decode).toHaveBeenCalledTimes(3)
  })

  it('checks the tree iteratively before native JSON repair can recurse into it', async () => {
    const doc = createDoc()
    let id = doc.root
    for (let i = 1; i < 128; i++) id = addChild(doc, id)
    await expect(read(doc)).resolves.toMatchObject({ meta: { nodeCount: 128 } })
    addChild(doc, id)
    await expect(read(doc)).rejects.toThrow(/128 levels/)
    const broken = createDoc()
    const child = addChild(broken, broken.root)
    broken.nodes[child].children = [broken.root]
    await expect(read(broken)).rejects.toThrow(/Invalid map tree/)
    broken.nodes[child].children = []
    broken.nodes[broken.root].children = []
    await expect(read(broken)).rejects.toThrow(/Invalid map tree/)
    const large = createDoc()
    for (let i = 0; i < 5000; i++) addChild(large, large.root)
    await expect(read(large)).rejects.toThrow(/5000 nodes/)
    await expect(read(Array(5001).fill({ text: 'idea' }))).rejects.toThrow(/5000 nodes/)
  })

  it('applies the same Markdown limits to create and import while preserving tasks, links and notes', async () => {
    const save = vi.spyOn(store, 'save').mockResolvedValue()
    for (const markdown of ['- x\n'.repeat(2001), 'x'.repeat(4097), 'a'.repeat(100001)]) {
      expect(tools.mindroot_create_map.input.safeParse({ markdown }).success).toBe(false)
      await expect(createMap(ctx, access, { format: 'md', content: markdown, open: false })).rejects.toThrow()
    }
    const deep = Array.from({ length: 129 }, (_, i) => ' '.repeat(i) + '- x').join('\n')
    await expect(createMap(ctx, access, { markdown: deep, open: false })).rejects.toThrow(/128 levels/)
    expect(save).not.toHaveBeenCalled()
    const markdown = '- [x] [文档](https://example.org)\n  > 已发布'
    await createMap(ctx, access, { markdown, title: '项目', open: false })
    const doc = save.mock.calls[0][0]
    expect(doc.nodes[doc.root].text).toBe('项目')
    expect(doc.nodes[doc.nodes[doc.root].children[0]]).toMatchObject({ text: '文档', link: 'https://example.org', done: true, notes: '已发布' })
  })

  it('imports safe OPML, FreeMind, generic trees and Canvas cards through the core importers', async () => {
    const opml = '<opml><body><outline text="Topic" url="file:///local"/></body></opml>'
    const doc = await importFile('opml', opml)
    expect(doc.nodes[doc.root].link).toBeUndefined()
    const mm = await importFile('mm', '<map><node TEXT="Topic" LINK="https://example.org"/></map>')
    expect(mm.nodes[mm.root].link).toBe('https://example.org')
    const generic = await read({ title: 'Topic', children: [{ name: 'idea', image: { asset: 'local' } }] })
    expect(generic.nodes[generic.nodes[generic.root].children[0]].image).toBeUndefined()
    const card = { id: '1', x: 0, y: 0, text: 'Topic' }
    const canvas = await importFile('canvas', JSON.stringify({ nodes: [card], edges: [] }))
    expect(canvas.nodes[canvas.root].text).toBe('Topic')
    await expect(importFile('canvas', JSON.stringify({ nodes: [card, card] }))).rejects.toThrow(/Duplicate Canvas/)
    await expect(importFile('mm', '<!DOCTYPE map><map><node/></map>')).rejects.toThrow(/DTD/)
    await expect(importFile('opml', '<opml><body>' + '<outline/>'.repeat(5001) + '</body></opml>')).rejects.toThrow(/5000 nodes/)
  })
})
