import { describe, expect, it } from 'vitest'
import { closeOpenMarkdown, splitFinished } from './chat-markdown'

describe('closeOpenMarkdown', () => {
  it('leaves finished Markdown alone', () => {
    const done = 'You have **3 tasks** due today:\n\n- One\n- `two`\n\n```\ncode\n```'
    expect(closeOpenMarkdown(done)).toBe(done)
  })

  it('closes bold and strikethrough cut off mid-word', () => {
    expect(closeOpenMarkdown('**Due tod')).toBe('**Due tod**')
    expect(closeOpenMarkdown('Done **bold** and ~~gone')).toBe('Done **bold** and ~~gone~~')
    expect(closeOpenMarkdown('**a ~~b')).toBe('**a ~~b~~**')
  })

  it('puts the closer before trailing space, where it still counts', () => {
    expect(closeOpenMarkdown('**Due ')).toBe('**Due**')
  })

  it('closes inline code and ignores markers inside it', () => {
    expect(closeOpenMarkdown('run `pnpm te')).toBe('run `pnpm te`')
    expect(closeOpenMarkdown('a `**` b')).toBe('a `**` b')
    expect(closeOpenMarkdown('**x `**` y')).toBe('**x `**` y**')
  })

  it('closes an open code fence', () => {
    expect(closeOpenMarkdown('Try:\n\n```ts\nconst a = 1')).toBe('Try:\n\n```ts\nconst a = 1\n```')
    expect(closeOpenMarkdown('~~~~\nx')).toBe('~~~~\nx\n~~~~')
  })

  it('only looks at the last paragraph', () => {
    const text = 'A stray ** here\n\nNext paragraph'
    expect(closeOpenMarkdown(text)).toBe(text)
  })

  it('drops a marker that has nothing after it yet', () => {
    expect(closeOpenMarkdown('Done.\n\n**')).toBe('Done.')
    expect(closeOpenMarkdown('**bold ~~')).toBe('**bold**')
  })

  it('skips escaped markers', () => {
    expect(closeOpenMarkdown('2 \\** 3')).toBe('2 \\** 3')
  })
})

describe('splitFinished', () => {
  it('splits off the paragraphs that are done', () => {
    expect(splitFinished('One.\n\nTwo.\n\nThr')).toEqual({ finished: ['One.\n\n', 'Two.\n\n'], tail: 'Thr' })
  })

  it('loses nothing', () => {
    const text = '# Head\n\nOne.\n\n- a\n- b\n\nTail'
    const { finished, tail } = splitFinished(text)
    expect(finished.join('') + tail).toBe(text)
  })

  it('waits while the next line could still belong to the list above', () => {
    const list = '- a\n\n- b\n\n  more of b'
    expect(splitFinished(list)).toEqual({ finished: [], tail: list })
    expect(splitFinished('1. a\n\n2. b').finished).toEqual([])
  })

  it('never splits inside a code fence', () => {
    const fenced = '```\nline\n\nafter blank\n'
    expect(splitFinished(fenced)).toEqual({ finished: [], tail: fenced })
    expect(splitFinished(`${fenced}\`\`\`\n\nNext`).finished).toEqual([`${fenced}\`\`\`\n\n`])
  })
})
