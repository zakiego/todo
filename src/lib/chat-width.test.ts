import { describe, expect, it } from 'vitest'
import { CHAT_DEFAULT_WIDTH, CHAT_MAX_WIDTH, CHAT_MIN_WIDTH, chatWidthCss, clampChatWidth } from './chat-width'

describe('clampChatWidth', () => {
  it('keeps a width inside the bounds', () => {
    expect(clampChatWidth(500, 1600)).toBe(500)
    expect(clampChatWidth(100, 1600)).toBe(CHAT_MIN_WIDTH)
    expect(clampChatWidth(2000, 2400)).toBe(CHAT_MAX_WIDTH)
  })

  it('leaves the page room in a narrow window', () => {
    expect(clampChatWidth(700, 1100)).toBe(620)
  })

  it('never goes under the minimum, however narrow the window', () => {
    expect(clampChatWidth(700, 600)).toBe(CHAT_MIN_WIDTH)
  })

  it('rounds to whole pixels', () => {
    expect(clampChatWidth(400.6, 1600)).toBe(401)
  })
})

describe('chatWidthCss', () => {
  it('falls back to the default when nothing was dragged', () => {
    expect(chatWidthCss(null, 1600)).toBe(CHAT_DEFAULT_WIDTH)
  })

  it('gives a dragged width in pixels, in bounds', () => {
    expect(chatWidthCss(480, 1600)).toBe('480px')
    expect(chatWidthCss(900, 1000)).toBe('520px')
  })
})
