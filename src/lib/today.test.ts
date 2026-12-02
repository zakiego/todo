import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getToday, msUntilMidnight, subscribeToday } from './today'

const subs: Array<() => void> = []
const listen = () => {
  const seen = vi.fn()
  subs.push(subscribeToday(seen))
  return seen
}

const HOUR = 60 * 60 * 1000

beforeEach(() => {
  vi.useFakeTimers()
  // A minute before the date turns over, in local time.
  vi.setSystemTime(new Date(2026, 10, 11, 23, 59, 0))
})
afterEach(() => {
  for (const unsubscribe of subs.splice(0)) unsubscribe()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('msUntilMidnight', () => {
  it('counts to the next local midnight', () => {
    expect(msUntilMidnight(new Date(2026, 10, 11, 23, 59, 30))).toBe(30_000)
    expect(msUntilMidnight(new Date(2026, 10, 11, 12, 0, 0))).toBe(12 * HOUR)
  })
})

describe('the today store', () => {
  it('wakes its readers at local midnight, with the new date', () => {
    const seen = listen()
    expect(getToday()).toBe('2026-11-11')
    vi.advanceTimersByTime(59_999)
    expect(seen).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(getToday()).toBe('2026-11-12')
  })

  it('sets itself again for the midnight after', () => {
    const seen = listen()
    vi.advanceTimersByTime(60_000 + 24 * HOUR)
    expect(seen).toHaveBeenCalledTimes(2)
    expect(getToday()).toBe('2026-11-13')
  })

  it('checks again when the page comes back into view', () => {
    const doc = new EventTarget()
    vi.stubGlobal('document', doc)
    const seen = listen()
    // A suspended app: the clock moved on, its timer never ran.
    vi.setSystemTime(new Date(2026, 10, 12, 8, 0, 0))
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(seen).toHaveBeenCalledTimes(1)
    expect(getToday()).toBe('2026-11-12')
    // Re-armed for the coming midnight, not the one it slept through.
    seen.mockClear()
    vi.advanceTimersByTime(16 * HOUR)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(getToday()).toBe('2026-11-13')
  })

  it('drops its timer and its page listener once nobody reads it', () => {
    const doc = new EventTarget()
    vi.stubGlobal('document', doc)
    const a = vi.fn()
    const b = vi.fn()
    const offA = subscribeToday(a)
    const offB = subscribeToday(b)
    expect(vi.getTimerCount()).toBe(1)
    offA()
    expect(vi.getTimerCount()).toBe(1)
    offB()
    expect(vi.getTimerCount()).toBe(0)
    doc.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(24 * HOUR)
    expect(a).not.toHaveBeenCalled()
    expect(b).not.toHaveBeenCalled()
  })
})
