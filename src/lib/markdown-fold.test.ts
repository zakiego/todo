import { describe, expect, it } from 'vitest'
import { foldEnd } from './markdown-fold'

const end = (text: string, n: number, labels = false) => {
  const lines = text.split('\n')
  return foldEnd((i) => lines[i - 1], lines.length, n, labels)
}

describe('foldEnd', () => {
  const doc = [
    '# Skripsi', // 1
    '- [ ] Mengkontak responden', // 2
    '\t- [ ] Baca pertanyaan', // 3
    '\t- [ ] Siapkan chat', // 4
    '- [ ] Revisi', // 5
    '', // 6
    '## Notes', // 7
    'some text', // 8
    '', // 9
    '# Kerjaan', // 10
    '- [ ] Apply', // 11
  ].join('\n')

  it('folds a heading up to the next heading of its level, leaving the blank lines', () => {
    expect(end(doc, 1)).toBe(8)
    expect(end(doc, 10)).toBe(11)
  })

  it('stops a smaller heading at the next one of its level or above', () => {
    expect(end(doc, 7)).toBe(8)
  })

  it('folds a list item over its sub-items only', () => {
    expect(end(doc, 2)).toBe(4)
  })

  it('folds nothing for an item with no sub-items, or a plain line', () => {
    expect(end(doc, 3)).toBeNull()
    expect(end(doc, 5)).toBeNull()
    expect(end(doc, 8)).toBeNull()
    expect(end(doc, 11)).toBeNull()
  })

  it('takes a blank line between sub-items and an item’s wrapped lines with it', () => {
    expect(end('- a\n\n    - b\n    more\n- c', 1)).toBe(4)
  })

  it('reads deeper levels by columns, spaces or tabs', () => {
    expect(end('- a\n    - b\n\t\t- c\n    - d\n- e', 2)).toBe(3)
  })

  it('folds a label up to the next label or heading, only with labels on', () => {
    const notes = 'Acme:\n1. Call\n2. Mail\n\nTodo:\n1. Ship\n# Done'
    expect(end(notes, 1, true)).toBe(3)
    expect(end(notes, 5, true)).toBe(6)
    expect(end(notes, 1)).toBeNull()
  })

  it('keeps labels inside a heading', () => {
    expect(end('# Week\nAcme:\n1. Call\n# Next', 1, true)).toBe(3)
  })
})
