import { describe, expect, it } from 'vitest'
import { firstOccurrence, matchesDate, nextOccurrence, type RecurrenceSpec } from './recurrence'
import { todayInTimezone } from './date'

const spec = (over: Partial<RecurrenceSpec>): RecurrenceSpec => ({
  frequency: 'daily',
  interval: 1,
  weekdays: null,
  dayOfMonth: null,
  startDate: '2026-07-01',
  endDate: null,
  ...over,
})

describe('daily', () => {
  it('fires every day from startDate', () => {
    expect(firstOccurrence(spec({}))).toBe('2026-07-01')
    expect(nextOccurrence(spec({}), '2026-07-01')).toBe('2026-07-02')
  })

  it('honours interval (every 3 days)', () => {
    const s = spec({ interval: 3 })
    expect(nextOccurrence(s, '2026-07-01')).toBe('2026-07-04')
    expect(matchesDate(s, '2026-07-05')).toBe(false)
  })

  it('never fires before startDate or after endDate', () => {
    const s = spec({ endDate: '2026-07-03' })
    expect(matchesDate(s, '2026-06-30')).toBe(false)
    expect(nextOccurrence(s, '2026-07-03')).toBeNull()
  })
})

describe('weekly', () => {
  it('defaults to the startDate weekday', () => {
    // 2026-07-01 is a Wednesday.
    const s = spec({ frequency: 'weekly' })
    expect(nextOccurrence(s, '2026-07-01')).toBe('2026-07-08')
  })

  it('fires on each listed weekday', () => {
    const s = spec({ frequency: 'weekly', weekdays: [1, 3, 5] }) // Mon/Wed/Fri
    expect(firstOccurrence(s)).toBe('2026-07-01') // Wed
    expect(nextOccurrence(s, '2026-07-01')).toBe('2026-07-03') // Fri
    expect(nextOccurrence(s, '2026-07-03')).toBe('2026-07-06') // Mon
  })

  it('bi-weekly skips the off week (Mon-first weeks)', () => {
    const s = spec({ frequency: 'weekly', interval: 2, weekdays: [3] })
    expect(nextOccurrence(s, '2026-07-01')).toBe('2026-07-15')
  })
})

describe('monthly', () => {
  it('fires on the same day of month', () => {
    const s = spec({ frequency: 'monthly', startDate: '2026-07-15' })
    expect(nextOccurrence(s, '2026-07-15')).toBe('2026-08-15')
  })

  it('clamps day 31 to short months', () => {
    const s = spec({ frequency: 'monthly', startDate: '2026-01-31', dayOfMonth: 31 })
    expect(nextOccurrence(s, '2026-01-31')).toBe('2026-02-28') // 2026 is not a leap year
    expect(nextOccurrence(s, '2026-02-28')).toBe('2026-03-31')
    expect(nextOccurrence(s, '2026-03-31')).toBe('2026-04-30')
  })

  it('honours interval (quarterly)', () => {
    const s = spec({ frequency: 'monthly', interval: 3, startDate: '2026-01-10' })
    expect(nextOccurrence(s, '2026-01-10')).toBe('2026-04-10')
  })

  it('snaps a mid-cycle startDate forward to the configured day', () => {
    const s = spec({ frequency: 'monthly', startDate: '2026-07-20', dayOfMonth: 15 })
    expect(firstOccurrence(s)).toBe('2026-08-15')
  })
})

describe('yearly', () => {
  it('fires on the anniversary', () => {
    const s = spec({ frequency: 'yearly', startDate: '2026-03-05' })
    expect(nextOccurrence(s, '2026-03-05')).toBe('2027-03-05')
  })

  it('clamps Feb 29 to Feb 28 in non-leap years', () => {
    const s = spec({ frequency: 'yearly', startDate: '2028-02-29' })
    expect(nextOccurrence(s, '2028-02-29')).toBe('2029-02-28')
    expect(nextOccurrence(s, '2031-02-28')).toBe('2032-02-29')
  })
})

describe('todayInTimezone', () => {
  it('resolves the calendar day in the given timezone', () => {
    const at = new Date('2026-07-01T18:00:00Z')
    expect(todayInTimezone('Asia/Makassar', at)).toBe('2026-07-02') // GMT+8
    expect(todayInTimezone('UTC', at)).toBe('2026-07-01')
  })
})
