import { describe, expect, it } from 'vitest'
import { plainLine, previewLine } from './markdown-preview'

// The text each inline mark covers, by style, for reading tests at a glance.
function styled(text: string) {
  return previewLine(text).marks.map((m) => [m.style, text.slice(m.from, m.to)])
}

describe('previewLine', () => {
  it('leaves plain text alone', () => {
    expect(previewLine('Reply to Dina')).toEqual({
      indent: 0,
      level: 0,
      marker: null,
      heading: null,
      marks: [],
      syntax: [],
    })
  })

  it('draws a bullet, a number or a checkbox for a list marker', () => {
    expect(previewLine('- milk').marker).toEqual({ to: 2, kind: 'bullet', label: '-', state: null })
    expect(previewLine('12. item').marker).toEqual({ to: 4, kind: 'number', label: '12.', state: null })
    expect(previewLine('- [ ] Reply').marker).toEqual({ to: 6, kind: 'task', label: '-', state: 'open' })
    expect(previewLine('1. [x] Done').marker).toEqual({ to: 7, kind: 'task', label: '1.', state: 'done' })
  })

  it('reads a cancelled task, written [-]', () => {
    expect(previewLine('- [-] Follow up').marker).toEqual({ to: 6, kind: 'task', label: '-', state: 'cancelled' })
  })

  it('reads a task in progress, written [/]', () => {
    expect(previewLine('- [/] Follow up').marker).toEqual({ to: 6, kind: 'task', label: '-', state: 'progress' })
  })

  it('takes the marker from the start of the line, indentation and all', () => {
    const p = previewLine('\t\t- [ ] logs first')
    expect(p).toMatchObject({ indent: 2, level: 2 })
    expect(p.marker?.to).toBe(8)
  })

  it('counts indentation in levels of a tab', () => {
    expect(previewLine('\tnote')).toMatchObject({ indent: 1, level: 1, marker: null })
    expect(previewLine('  note').level).toBe(0.5)
  })

  it('reads a heading and where its marks end', () => {
    expect(previewLine('## Personal').heading).toEqual({ level: 2, to: 3 })
    expect(previewLine('# Helm').heading).toEqual({ level: 1, to: 2 })
    expect(previewLine('#hashtag').heading).toBeNull()
    expect(previewLine('\t# not a heading').heading).toBeNull()
  })

  it('styles inline markup and marks its delimiters', () => {
    const text = '**Ropi** said *now*, see `deploy` ~~maybe~~'
    expect(styled(text)).toEqual([
      ['code', 'deploy'],
      ['strong', 'Ropi'],
      ['strike', 'maybe'],
      ['em', 'now'],
    ])
    expect(previewLine(text).syntax.map((s) => text.slice(s.from, s.to))).toEqual([
      '`',
      '`',
      '**',
      '**',
      '~~',
      '~~',
      '*',
      '*',
    ])
  })

  it('styles a list item text, not its marker', () => {
    expect(styled('- [ ] **ship** it')).toEqual([['strong', 'ship']])
    expect(styled('* not em*')).toEqual([])
  })

  it('leaves loose asterisks, underscores and code contents alone', () => {
    expect(styled('5 * 3 * 2')).toEqual([])
    expect(styled('snake_case_name')).toEqual([])
    expect(styled('`**raw**`')).toEqual([['code', '**raw**']])
  })
})

describe('plainLine', () => {
  it('leaves the words and drops the markup', () => {
    expect(plainLine('- [x] **Ship** the `build`')).toBe('Ship the build')
    expect(plainLine('## Next up')).toBe('Next up')
    expect(plainLine('    1. first')).toBe('first')
    expect(plainLine('just words')).toBe('just words')
    expect(plainLine('    indented')).toBe('indented')
  })
})
