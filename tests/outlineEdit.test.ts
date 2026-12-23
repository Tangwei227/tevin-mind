import { describe, expect, it } from 'vitest'
import { parseOutline } from '../src/core/outline'
import { parseOutlineRow, pasteOutlineRows, setOutlineRow } from '../src/core/outlineEdit'
import { collectTasks } from '../src/core/tasks'
import { addChild, createDoc } from '../src/core/tree'

describe('Markdown in editable outline rows', () => {
  it('converts compact and standard Markdown task markers without changing unrelated text', () => {
    for (const prefix of ['[]', '[ ] ', '- [ ] ', '* [] ', '1. [ ] ']) {
      expect(parseOutlineRow(prefix + '项目')).toEqual({ done: false, text: '项目' })
    }
    expect(parseOutlineRow('[x]')).toEqual({ text: '', done: true })
    expect(parseOutlineRow('- [X] 收尾')).toEqual({ done: true, text: '收尾' })
    for (const text of ['list[]', '参考 [x] 示例', '[ ](not a url)', '[View](javascript:ignore)', '[View](https://)']) {
      expect(parseOutlineRow(text)).toEqual({ text })
    }
  })

  it('preserves task metadata and the remaining lines of an existing idea', () => {
    const doc = createDoc('First line\nSecond line')
    const node = doc.nodes[doc.root]
    node.due = '2026-12-29'
    node.notes = 'Do not replace'
    setOutlineRow(node, parseOutlineRow('[X] [Docs](https://example.org/path)'))
    setOutlineRow(node, parseOutlineRow('Changed'))
    expect(node).toMatchObject({
      done: true, due: '2026-12-29', link: 'https://example.org/path',
      text: 'Changed\nSecond line', notes: 'Do not replace',
    })
    expect(collectTasks(doc)).toMatchObject([{ done: true, text: 'Changed Second line' }])
  })

  it('pastes Markdown headings, tasks, nested lists, links and notes, leaving the importer’s checklist defaults intact', () => {
    const doc = createDoc('Root')
    const id = addChild(doc, doc.root, 'Original')
    const child = addChild(doc, id, 'Keep me')
    const markdown = '# Team\n- [ ] Prepare\n  > Ask first\n  - [Specs](https://example.org)\n- [x] Done\n# Other'
    pasteOutlineRows(doc, id, markdown, true, doc.root)
    const team = doc.nodes[id]
    expect(team.text).toBe('Team')
    expect(doc.nodes[doc.root].children.map(k => doc.nodes[k].text)).toEqual(['Team', 'Other'])
    expect(team.children[0]).toBe(child)
    const pending = doc.nodes[team.children[1]]
    expect(pending).toMatchObject({ text: 'Prepare', notes: 'Ask first', done: false })
    expect(doc.nodes[pending.children[0]]).toMatchObject({ text: 'Specs', link: 'https://example.org' })
    expect(doc.nodes[team.children[2]]).toMatchObject({ text: 'Done', done: true })
    expect(parseOutline(markdown)[0].checklist).toHaveLength(2)
  })

  it('appends children to a populated row without overwriting text and keeps a focused root inside the branch', () => {
    const doc = createDoc('Root')
    const id = addChild(doc, doc.root, 'Branch')
    pasteOutlineRows(doc, id, '- One\n- Two', false, id)
    expect(doc.nodes[id].text).toBe('Branch')
    pasteOutlineRows(doc, id, '- New title\n- Three', true, id)
    expect(doc.nodes[id].text).toBe('New title')
    expect(doc.nodes[id].children.map(k => doc.nodes[k].text)).toEqual(['One', 'Two', 'Three'])
    expect(doc.nodes[doc.root].children).toEqual([id])
  })
})
