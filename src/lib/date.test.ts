import { describe, expect, it } from 'vitest'
import {
  bucketFor,
  formatDayShort,
  formatWeekRange,
  isRealDate,
  monthGrid,
  nextWeek,
  quickDates,
  relativeDayLabel,
  relativeWeekLabel,
  startOfWeek,
  thisWeekend,
  weekdayShort,
} from './date'

// 2026-09-20 is a Sunday: the last day of the week that starts Mon Sep 14.
const SUNDAY = '2026-09-20'

describe('startOfWeek', () => {
  it('returns the Monday of the week', () => {
    expect(startOfWeek('2026-09-23')).toBe('2026-09-21')
    expect(startOfWeek('2026-09-21')).toBe('2026-09-21')
  })

  it('takes a Sunday back to the Monday before it', () => {
    expect(startOfWeek(SUNDAY)).toBe('2026-09-14')
  })

  it('crosses month and year edges', () => {
    expect(startOfWeek('2026-10-01')).toBe('2026-09-28')
    expect(startOfWeek('2027-01-01')).toBe('2026-12-28')
  })
})

describe('formatWeekRange', () => {
  it('names the month once when the week stays inside it', () => {
    expect(formatWeekRange('2026-09-21', SUNDAY)).toBe('Sep 21–27')
  })

  it('names both months when the week crosses into the next', () => {
    expect(formatWeekRange('2026-09-28', SUNDAY)).toBe('Sep 28–Oct 4')
    expect(formatWeekRange('2026-12-28', SUNDAY)).toBe('Dec 28–Jan 3')
  })
})

describe('the year, when it is not this one', () => {
  it('leaves this year alone and names any other', () => {
    expect(formatDayShort('2026-07-27', SUNDAY)).toBe('Mon, Jul 27')
    expect(formatDayShort('2023-10-31', SUNDAY)).toBe('Tue, Oct 31, 2023')
    expect(relativeDayLabel('2023-10-31', SUNDAY)).toBe('Tue, Oct 31, 2023')
    expect(relativeDayLabel('2027-01-05', SUNDAY)).toBe('Tue, Jan 5, 2027')
  })

  it('does the same for a week, one straddling New Year counting as this year', () => {
    expect(formatWeekRange('2023-10-09', SUNDAY)).toBe('Oct 9–15, 2023')
    expect(relativeWeekLabel('2023-10-09', SUNDAY)).toBe('Week of Oct 9, 2023')
    expect(formatWeekRange('2026-12-28', SUNDAY)).toBe('Dec 28–Jan 3')
  })
})

describe('isRealDate', () => {
  it('knows the calendar', () => {
    expect(isRealDate('2026-02-28')).toBe(true)
    expect(isRealDate('2028-02-29')).toBe(true)
    expect(isRealDate('2026-02-31')).toBe(false)
    expect(isRealDate('2026-13-01')).toBe(false)
  })
})

describe('relativeWeekLabel', () => {
  it('names the weeks around this one', () => {
    expect(relativeWeekLabel('2026-09-14', SUNDAY)).toBe('This week')
    expect(relativeWeekLabel('2026-09-21', SUNDAY)).toBe('Next week')
    expect(relativeWeekLabel('2026-09-28', SUNDAY)).toBe('In 2 weeks')
    expect(relativeWeekLabel('2026-09-07', SUNDAY)).toBe('Last week')
  })

  it('names the Monday further out', () => {
    expect(relativeWeekLabel('2026-10-12', SUNDAY)).toBe('Week of Oct 12')
    expect(relativeWeekLabel('2026-08-31', SUNDAY)).toBe('Week of Aug 31')
  })
})

describe('bucketFor', () => {
  const day = (dueDate: string | null, today = SUNDAY) => bucketFor({ dueDate, dueWeek: null }, today)
  const week = (dueWeek: string) => bucketFor({ dueDate: null, dueWeek }, SUNDAY)

  it('keeps tomorrow under Tomorrow when it starts the next week', () => {
    expect(day('2026-09-21')).toBe('tomorrow')
  })

  it('puts the rest of next week under Next week', () => {
    expect(day('2026-09-22')).toBe('nextWeek')
    expect(day('2026-09-27')).toBe('nextWeek')
    expect(day('2026-09-28')).toBe('later')
  })

  it('goes by the calendar week, not the next seven days', () => {
    // From a Wednesday, Saturday is this week and Monday is already the next.
    expect(day('2026-09-19', '2026-09-16')).toBe('week')
    expect(day('2026-09-21', '2026-09-16')).toBe('nextWeek')
  })

  it('never puts a week-level task under Today', () => {
    expect(week('2026-09-14')).toBe('week')
    expect(week('2026-09-21')).toBe('nextWeek')
    expect(week('2026-09-28')).toBe('later')
  })

  it("makes last week's task overdue", () => {
    expect(week('2026-09-07')).toBe('overdue')
    expect(day('2026-09-19')).toBe('overdue')
  })

  it('leaves an unscheduled task for Someday', () => {
    expect(day(null)).toBe('none')
  })
})

// 2026-09-20 is a Sunday, so the week below runs Sun → Sat.
const SUN = '2026-09-20'
const MON = '2026-09-21'
const WED = '2026-09-23'
const FRI = '2026-09-25'
const SAT = '2026-09-26'

describe('thisWeekend', () => {
  it('is the coming Saturday on a weekday', () => {
    expect(thisWeekend(MON)).toBe('2026-09-26')
    expect(thisWeekend(WED)).toBe('2026-09-26')
    expect(thisWeekend(FRI)).toBe('2026-09-26')
  })

  it('is today when the weekend is already here', () => {
    expect(thisWeekend(SAT)).toBe(SAT)
    expect(thisWeekend(SUN)).toBe(SUN)
  })
})

describe('nextWeek', () => {
  it('is next Monday, not seven days out', () => {
    expect(nextWeek(MON)).toBe('2026-09-28')
    expect(nextWeek(WED)).toBe('2026-09-28')
    expect(nextWeek(SAT)).toBe('2026-09-28')
  })

  it('is tomorrow on a Sunday', () => {
    expect(nextWeek(SUN)).toBe(MON)
  })
})

describe('quickDates', () => {
  it('offers today and tomorrow, with the weekday each lands on', () => {
    expect(quickDates(WED).map((d) => [d.label, d.iso, d.weekday])).toEqual([
      ['Today', WED, 'Wed'],
      ['Tomorrow', '2026-09-24', 'Thu'],
    ])
  })

  it('rolls tomorrow into the next month', () => {
    expect(quickDates('2026-09-30').map((d) => d.iso)).toEqual(['2026-09-30', '2026-10-01'])
  })
})

describe('weekdayShort', () => {
  it('names the day', () => {
    expect(weekdayShort(SUN)).toBe('Sun')
    expect(weekdayShort(MON)).toBe('Mon')
  })
})

describe('monthGrid', () => {
  const weeks = (y: number, m: number) => monthGrid(y, m).length / 7

  it('starts on the Monday on or before the 1st and ends on a Sunday', () => {
    const cells = monthGrid(2026, 8) // September 2026
    expect(cells[0].iso).toBe('2026-08-31')
    expect(cells[cells.length - 1].iso).toBe('2026-10-04')
  })

  it('stops at the week the month ends in', () => {
    expect(weeks(2026, 8)).toBe(5) // Sep 2026: Tue 1st, 30 days
    expect(weeks(2026, 10)).toBe(6) // Nov 2026: Sun 1st, so the 1st is week one's last cell
    expect(weeks(2027, 1)).toBe(4) // Feb 2027: Mon 1st, 28 days, four exact weeks
  })

  it('marks the days that belong to the month', () => {
    const cells = monthGrid(2026, 8)
    expect(cells.filter((c) => c.inMonth)).toHaveLength(30)
    expect(cells[0].inMonth).toBe(false)
  })
})
