import { describe, expect, it } from 'vitest'
import { saveFailure } from './errors'

describe('saveFailure', () => {
  it('only blames the connection when the request never got there', () => {
    expect(saveFailure(new TypeError('Failed to fetch'))).toContain('Check your connection')
    expect(saveFailure(new Error('[{"code":"too_big"}]'))).not.toContain('connection')
  })

  it('passes on a limit stated in words, not a dump of JSON', () => {
    expect(saveFailure(new Error('A task can hold up to 200 links'))).toBe('A task can hold up to 200 links')
    expect(saveFailure(new Error('[{"code":"too_big","maximum":300}]'))).toBe("Couldn't save. The server turned it down.")
    expect(saveFailure(new Error('x'.repeat(500)))).toBe("Couldn't save. The server turned it down.")
  })
})
