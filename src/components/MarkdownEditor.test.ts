import { EditorState } from '@codemirror/state'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lineHash, writeFolds } from '@/lib/fold-memory'
import { foldingForTests, outsideChange } from './MarkdownEditor'

const { extension, fold, folded } = foldingForTests
const KEY = 'notebook:test'

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  })
  return () => vi.unstubAllGlobals()
})

// A note with these lines folded and remembered, the way the editor leaves it.
function note(text: string, lines: number[]): EditorState {
  const state = EditorState.create({ doc: text, extensions: extension() })
  writeFolds(KEY, lines.map((n) => ({ line: n, hash: lineHash(state.doc.line(n).text) })))
  return state.update({ effects: fold(lines) }).state
}

function receive(state: EditorState, value: string): EditorState {
  const change = outsideChange(state, value, KEY)
  if (!change) return state
  return state.update(change).state
}

const NOTE = ['- [ ] Prep the interview', '  - read part 6', '  - read part 7', '- [ ] Post the photo'].join('\n')

describe('outsideChange', () => {
  it('keeps a folded item folded when its own line changes', () => {
    const state = receive(note(NOTE, [1]), NOTE.replace('- [ ] Prep', '- [x] Prep'))
    expect(state.doc.line(1).text).toBe('- [x] Prep the interview')
    expect(folded(state)).toEqual([1])
  })

  it('keeps a fold when the line gets longer at its end', () => {
    const state = receive(note(NOTE, [1]), NOTE.replace('Prep the interview', 'Prep the interview today'))
    expect(folded(state)).toEqual([1])
  })

  it('follows a folded item that moved down', () => {
    const state = receive(note(NOTE, [1]), `- [ ] New first\n${NOTE}`)
    expect(folded(state)).toEqual([2])
  })

  it('keeps a fold when a line is added under it', () => {
    const state = receive(note(NOTE, [1]), NOTE.replace('read part 7', 'read part 7\n  - read part 8'))
    expect(folded(state)).toEqual([1])
  })

  it('drops a fold whose line is gone', () => {
    const state = receive(note(NOTE, [1]), '- [ ] Post the photo')
    expect(folded(state)).toEqual([])
  })

  it('does nothing when the text is the same', () => {
    expect(outsideChange(note(NOTE, [1]), NOTE)).toBeNull()
  })
})
