import { describe, expect, it } from 'vitest'
import { parseInterface, simpleAllows } from './interface'

describe('parseInterface', () => {
  it('reads simple', () => {
    expect(parseInterface('simple')).toBe('simple')
  })

  it('falls back to standard for anything else', () => {
    expect(parseInterface('standard')).toBe('standard')
    expect(parseInterface(null)).toBe('standard')
    expect(parseInterface(undefined)).toBe('standard')
    expect(parseInterface('Simple')).toBe('standard')
    expect(parseInterface('')).toBe('standard')
  })
})

describe('simpleAllows', () => {
  it('keeps the list and Settings', () => {
    expect(simpleAllows('/')).toBe(true)
    expect(simpleAllows('/settings')).toBe(true)
    expect(simpleAllows('/settings/')).toBe(true)
  })

  it('sends everything else home', () => {
    for (const p of ['/upcoming', '/inbox', '/browse', '/calendar', '/focus', '/projects/p1', '/tags/t1', '/settingsx'])
      expect(simpleAllows(p)).toBe(false)
  })
})
