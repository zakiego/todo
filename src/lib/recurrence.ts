// Pure recurrence math over "YYYY-MM-DD" strings, no DB, no clock, so it's
// trivially testable. The services layer (server/services/recurring.ts) owns
// persistence and materialization; this module only answers "does this date
// match the rule?" and "what's the next occurrence?".
import { addDays, diffDays, fromISODate, startOfWeek } from './date'

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly'
export const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'monthly', 'yearly']

export interface RecurrenceSpec {
  frequency: Frequency
  /** Every N days/weeks/months/years. */
  interval: number
  /** Weekly only: weekdays that fire, 0=Sun … 6=Sat. Defaults to startDate's weekday. */
  weekdays: number[] | null
  /** Monthly only: day of month, clamped to the month's length. Defaults to startDate's day. */
  dayOfMonth: number | null
  /** First day the rule can fire ("YYYY-MM-DD"). */
  startDate: string
  /** Last day the rule can fire, inclusive, or null for no end. */
  endDate: string | null
}

// Guard for the day-by-day scan in nextOccurrence: ~10 years covers any sane
// interval (yearly × 10) without risking an unbounded loop.
const MAX_SCAN_DAYS = 3700

function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate()
}

/** Whether the rule fires on `iso` (ignoring endCount, which needs DB state). */
export function matchesDate(spec: RecurrenceSpec, iso: string): boolean {
  if (iso < spec.startDate) return false
  if (spec.endDate && iso > spec.endDate) return false
  const d = fromISODate(iso)
  const s = fromISODate(spec.startDate)
  switch (spec.frequency) {
    case 'daily':
      return diffDays(spec.startDate, iso) % spec.interval === 0
    case 'weekly': {
      const days = spec.weekdays?.length ? spec.weekdays : [s.getDay()]
      if (!days.includes(d.getDay())) return false
      const weeks = diffDays(startOfWeek(spec.startDate), startOfWeek(iso)) / 7
      return weeks % spec.interval === 0
    }
    case 'monthly': {
      const dom = spec.dayOfMonth ?? s.getDate()
      // Month-end clamp: "the 31st" fires on Feb 28 / Apr 30.
      if (d.getDate() !== Math.min(dom, daysInMonth(d.getFullYear(), d.getMonth()))) return false
      const months = (d.getFullYear() - s.getFullYear()) * 12 + (d.getMonth() - s.getMonth())
      return months % spec.interval === 0
    }
    case 'yearly': {
      if (d.getMonth() !== s.getMonth()) return false
      // Feb-29 anniversaries clamp to Feb 28 in non-leap years.
      if (d.getDate() !== Math.min(s.getDate(), daysInMonth(d.getFullYear(), d.getMonth()))) return false
      return (d.getFullYear() - s.getFullYear()) % spec.interval === 0
    }
  }
}

/** The first occurrence strictly after `after`, or null if the rule has ended. */
export function nextOccurrence(spec: RecurrenceSpec, after: string): string | null {
  let cur = after < spec.startDate ? addDays(spec.startDate, -1) : after
  for (let i = 0; i < MAX_SCAN_DAYS; i++) {
    cur = addDays(cur, 1)
    if (spec.endDate && cur > spec.endDate) return null
    if (matchesDate(spec, cur)) return cur
  }
  return null
}

/** The first occurrence on/after `from` (default: the rule's startDate). */
export function firstOccurrence(spec: RecurrenceSpec, from: string = spec.startDate): string | null {
  const start = from > spec.startDate ? from : spec.startDate
  if (matchesDate(spec, start)) return start
  return nextOccurrence(spec, start)
}
