import { afterEach, expect, it, vi } from 'vitest'
import { createDoc } from '../src/core/tree'
import { buildPng } from '../src/io/exporters'
import { closeDoc, openDoc } from '../src/state/doc'
import { useUi } from '../src/state/ui'
import { copyMapImage } from '../src/ui/copyMapImage'

vi.mock('../src/io/exporters', () => ({ buildPng: vi.fn() }))

afterEach(() => {
  closeDoc()
  useUi.setState({ toasts: [] })
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it('starts the clipboard write during the user gesture, before PNG rendering', async () => {
  const doc = createDoc('Project')
  openDoc(doc)
  const blob = new Blob(['test'], { type: 'image/png' })
  vi.mocked(buildPng).mockResolvedValue({ blob, width: 600, height: 300 })
  class Item {
    constructor(public data: Record<string, Promise<Blob>>) {}
  }
  const write = vi.fn(async ([item]: Item[]) => {
    expect(await item.data['image/png']).toBe(blob)
  })
  vi.stubGlobal('ClipboardItem', Item)
  vi.stubGlobal('navigator', { clipboard: { write } })

  const copying = copyMapImage()
  expect(write).toHaveBeenCalledOnce()
  expect(buildPng).not.toHaveBeenCalled()
  expect(await copying).toBe(true)
  expect(buildPng).toHaveBeenCalledWith(doc, { dark: useUi.getState().dark, transparent: false, scale: 2 })
})

it('does not render a PNG when there is no map or no image clipboard support', async () => {
  vi.stubGlobal('ClipboardItem', undefined)
  expect(await copyMapImage()).toBe(false)
  expect(useUi.getState().toasts).toHaveLength(0)
  openDoc(createDoc('Project'))
  expect(await copyMapImage()).toBe(false)
  expect(useUi.getState().toasts.at(-1)?.kind).toBe('error')
  expect(buildPng).not.toHaveBeenCalled()
})
