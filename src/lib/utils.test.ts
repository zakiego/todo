import { describe, expect, it } from 'vitest'
import { avatarInitial, firstGrapheme, formatCount } from './utils'

describe('avatarInitial', () => {
  it('takes the first character whole, emoji included', () => {
    expect(firstGrapheme('🦊 Fox')).toBe('🦊')
    expect(firstGrapheme('👩‍💻 Dev')).toBe('👩‍💻')
    expect(avatarInitial('🦊 Fox')).toBe('🦊')
  })

  it('skips leading space, then falls back on the email, then O', () => {
    expect(avatarInitial('  ada')).toBe('A')
    expect(avatarInitial('', 'zed@example.com')).toBe('Z')
    expect(avatarInitial(null, null)).toBe('O')
  })
})

describe('formatCount', () => {
  it('groups digits', () => {
    expect(formatCount(7)).toBe('7')
    expect(formatCount(1284)).toBe(new Intl.NumberFormat().format(1284))
  })
})
