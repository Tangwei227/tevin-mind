import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetMeasureCache, wrapText } from '../src/core/measure'

// Use predictable variable-width glyphs and count the work passed to the canvas.
let measured = 0
function measureText(value: string) {
  measured += value.length
  // Fail early on a quadratic regression instead of filling the cache with huge suffixes.
  if (measured > 100000) throw new Error('Too many characters measured')
  return { width: Array.from(value).reduce((n, c) => n + (c === 'W' ? 2 : 1), 0) }
}
const font = '14px sans-serif'

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText } as unknown as CanvasRenderingContext2D)
})
beforeEach(() => {
  resetMeasureCache()
  measured = 0
})
afterAll(() => vi.restoreAllMocks())

describe('wrapping long ideas', () => {
  it('wraps a URL after a short word and keeps the last fragment on the same line as the next word', () => {
    expect(wrapText('看 http://abc ok', font, 7)).toEqual({ lines: ['看', 'http://', 'abc ok'], width: 7 })
    expect(wrapText('aWWbcWW', font, 4)).toEqual({ lines: ['aW', 'Wbc', 'WW'], width: 4 })
  })

  it('keeps explicit newlines, internal whitespace and empty lines', () => {
    expect(wrapText('one  two  three\n\nfour\n', font, 8)).toEqual({ lines: ['one  two', 'three', '', 'four', ''], width: 8 })
    expect(wrapText('', font, 8)).toEqual({ lines: [''], width: 0 })
  })

  it('never splits surrogate pairs or a grapheme wider than the box', () => {
    expect(wrapText('A🚀B🌱C', font, 2).lines).toEqual(['A🚀', 'B🌱', 'C'])
    expect(wrapText('e\u0301👩‍💻👍🏽', font, 1).lines).toEqual(['e\u0301', '👩‍💻', '👍🏽'])
    expect(wrapText('WW', font, 1)).toEqual({ lines: ['W', 'W'], width: 2 })
  })

  it('bounds measured text volume across a long Chinese paragraph and reuses the result', () => {
    const text = Array.from({ length: 4096 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('')
    const wrapped = wrapText(text, font, 32)
    expect(wrapped.lines).toHaveLength(128)
    expect(wrapped.lines.join('')).toBe(text)
    expect(wrapped.width).toBe(32)
    expect(measured).toBeLessThan(text.length * 20)
    const before = measured
    expect(wrapText(text, font, 32)).toBe(wrapped)
    expect(measured).toBe(before)
  })
})
