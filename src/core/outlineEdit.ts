import { parseOutline, type OutNode } from './outline'
import { addChild, addSibling } from './tree'
import type { MapDoc, MindNode } from './types'

/** While editing one row, only a leading task marker or a complete web link is special. */
export function parseOutlineRow(value: string): Pick<MindNode, 'text' | 'done' | 'link'> {
  const task = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\[([ xX]?)\](?!\()\s*/.exec(value)
  const text = task ? value.slice(task[0].length) : value
  const row: Pick<MindNode, 'text' | 'done' | 'link'> = { text }
  if (task) row.done = task[1].toLowerCase() === 'x'
  const link = /^\[([^\]]+)\]\((https?:\/\/[^\s]+)\)$/i.exec(text)
  if (link) {
    try {
      new URL(link[2])
      row.text = link[1]
      row.link = link[2]
    } catch { /* Keep malformed links as plain text. */ }
  }
  return row
}

/** Never replace hidden lines, attached notes, due dates or other metadata when changing the title. */
export function setOutlineRow(node: MindNode, row: ReturnType<typeof parseOutlineRow>) {
  const newline = node.text.indexOf('\n')
  node.text = row.text + (newline < 0 ? '' : node.text.slice(newline))
  if (row.done !== undefined) node.done = row.done
  if (row.link) node.link = row.link
}

/**
 * Paste a Markdown forest as a single edit. Fill an empty or fully selected row,
 * otherwise keep the row's text and append the pasted ideas as children.
 */
export function pasteOutlineRows(doc: MapDoc, id: string, markdown: string, replace: boolean, root: string) {
  const forest = parseOutline(markdown, { tasksAsNodes: true })
  const insert = (target: string, item: OutNode) => {
    const node = doc.nodes[target]
    setOutlineRow(node, item.link ? item : parseOutlineRow(item.text))
    if (item.notes) node.notes = node.notes ? node.notes + '\n' + item.notes : item.notes
    for (const child of item.children) insert(addChild(doc, target), child)
  }
  let previous = id
  forest.forEach((item, i) => {
    if (!replace) previous = addChild(doc, id)
    else if (i > 0) previous = id === root || !doc.nodes[id].parentId ? addChild(doc, id) : addSibling(doc, previous)
    insert(previous, item)
  })
}
