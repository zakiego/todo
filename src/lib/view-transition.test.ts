import { describe, expect, it } from 'vitest'
import { stackMove } from '@/lib/view-transition'

describe('stackMove', () => {
  it('pushes going deeper', () => {
    expect(stackMove('/browse', '/inbox', false)).toBe('push')
    expect(stackMove('/', '/projects/abc', false)).toBe('push')
  })

  it('switches tabs at once, even from deep inside another tab', () => {
    expect(stackMove('/', '/upcoming', false)).toBe(null)
    expect(stackMove('/inbox', '/', false)).toBe(null)
    expect(stackMove('/projects/abc', '/upcoming', false)).toBe(null)
    expect(stackMove('/settings', '/calendar', false)).toBe(null)
  })

  it('pops on a real back', () => {
    expect(stackMove('/inbox', '/browse', true)).toBe('pop')
    expect(stackMove('/projects/abc', '/', true)).toBe('pop')
    expect(stackMove('/settings', '/', true)).toBe('pop')
  })

  it('swaps at once on a step back that lands deeper', () => {
    expect(stackMove('/', '/inbox', true)).toBe(null)
  })

  it("pops to the root of the screen's own tab", () => {
    expect(stackMove('/inbox', '/browse', false)).toBe('pop')
    expect(stackMove('/focus', '/browse', false)).toBe('pop')
  })
})
