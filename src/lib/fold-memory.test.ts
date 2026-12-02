import { describe, expect, it } from 'vitest'
import { lineHash, placeFolds } from './fold-memory'

const place = (saved: { line: number; text: string }[], doc: string[]) =>
  placeFolds(
    saved.map((f) => ({ line: f.line, hash: lineHash(f.text) })),
    (n) => doc[n - 1],
    doc.length,
  )

describe('placeFolds', () => {
  const doc = ['# Skripsi', '- a', '# Kerjaan', '- b', '# Coding', '- c']

  it('keeps a fold on its line while the line still matches', () => {
    expect(place([{ line: 3, text: '# Kerjaan' }, { line: 5, text: '# Coding' }], doc)).toEqual([3, 5])
  })

  it('finds a line that moved by its text', () => {
    const moved = ['new line', ...doc]
    expect(place([{ line: 3, text: '# Kerjaan' }], moved)).toEqual([4])
  })

  it('picks the nearest of several lines with the same text', () => {
    const twice = ['# A', '- x', '# A', '- y', '', '# A', '- z']
    expect(place([{ line: 5, text: '# A' }], twice)).toEqual([6])
  })

  it('drops a fold whose line is gone', () => {
    expect(place([{ line: 3, text: '# Gone' }], doc)).toEqual([])
  })

  it('places two folds of the same text on different lines', () => {
    const twice = ['# A', '- x', '# A', '- y']
    expect(place([{ line: 1, text: '# A' }, { line: 9, text: '# A' }], twice)).toEqual([1, 3])
  })
})
