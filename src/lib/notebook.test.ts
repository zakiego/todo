import { describe, expect, it } from 'vitest'
import { editedLabel, notebookName, notebookPreview } from './notebook'

describe('notebookName', () => {
  it('falls back to Untitled', () => {
    expect(notebookName('Ideas')).toBe('Ideas')
    expect(notebookName('  ')).toBe('Untitled')
  })
})

describe('notebookPreview', () => {
  it('takes the first line with words on it, without its markers', () => {
    expect(notebookPreview('\n\n## Plan\n- a')).toBe('Plan')
    expect(notebookPreview('- [ ] **Call** Budi')).toBe('Call Budi')
    expect(notebookPreview('1. First')).toBe('First')
    expect(notebookPreview('   \n')).toBe('')
  })

  it('cuts a long line short', () => {
    expect(notebookPreview('x'.repeat(200), 10)).toBe(`${'x'.repeat(9)}…`)
  })
})

describe('editedLabel', () => {
  const now = new Date(2026, 10, 18, 15, 0).getTime()
  it('gives the time today, Yesterday, then the day', () => {
    expect(editedLabel(new Date(2026, 10, 18, 9, 5).getTime(), now)).toBe('09:05')
    expect(editedLabel(new Date(2026, 10, 17, 23, 0).getTime(), now)).toBe('Yesterday')
    expect(editedLabel(new Date(2026, 10, 10, 8, 0).getTime(), now)).toBe('Tue, Nov 10')
  })
})
