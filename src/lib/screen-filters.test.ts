import { describe, expect, it } from 'vitest'
import { dueByToday, dueFrom, onToday } from './screen-filters'

// 2026-09-29 is a Tuesday, in the week that runs Mon Sep 28 to Sun Oct 4.
const TUESDAY = '2026-09-29'
const THIS_WEEK = '2026-09-28'
const day = (dueDate: string | null) => ({ dueDate, dueWeek: null })
const week = (dueWeek: string) => ({ dueDate: null, dueWeek })

describe('dueByToday', () => {
  it('takes what is due today or overdue', () => {
    expect(dueByToday(day(TUESDAY), TUESDAY)).toBe(true)
    expect(dueByToday(day('2026-09-28'), TUESDAY)).toBe(true)
    expect(dueByToday(week('2026-09-21'), TUESDAY)).toBe(true)
  })

  it("doesn't count this week's plans as due", () => {
    expect(dueByToday(week(THIS_WEEK), TUESDAY)).toBe(false)
    expect(dueByToday(day('2026-09-30'), TUESDAY)).toBe(false)
  })
})

describe('onToday', () => {
  it('lists what is due by today', () => {
    expect(onToday(day(TUESDAY), TUESDAY)).toBe(true)
    expect(onToday(day('2026-09-21'), TUESDAY)).toBe(true)
    expect(onToday(week('2026-09-21'), TUESDAY)).toBe(true)
  })

  it('lists the tasks planned for this week as a whole, all week', () => {
    expect(onToday(week(THIS_WEEK), THIS_WEEK)).toBe(true)
    expect(onToday(week(THIS_WEEK), TUESDAY)).toBe(true)
    expect(onToday(week(THIS_WEEK), '2026-10-04')).toBe(true)
  })

  it('leaves out later days of this week and later weeks', () => {
    expect(onToday(day('2026-09-30'), TUESDAY)).toBe(false)
    expect(onToday(day('2026-10-02'), TUESDAY)).toBe(false)
    expect(onToday(week('2026-10-05'), TUESDAY)).toBe(false)
    expect(onToday(day(null), TUESDAY)).toBe(false)
  })
})

describe('dueFrom', () => {
  it('lists today onwards and this week onwards', () => {
    expect(dueFrom(day(TUESDAY), TUESDAY)).toBe(true)
    expect(dueFrom(week(THIS_WEEK), TUESDAY)).toBe(true)
    expect(dueFrom(day('2026-09-28'), TUESDAY)).toBe(false)
    expect(dueFrom(week('2026-09-21'), TUESDAY)).toBe(false)
  })
})
