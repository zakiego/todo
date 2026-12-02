// Which tasks the date screens list, as plain predicates. The screens filter
// with these, and so does the check for whether a new task landed on the screen
// you're looking at (useScreenContext), so the two can't drift apart.
import { bucketFor, startOfWeek } from './date'
import type { Task } from './types'

type Dated = Pick<Task, 'dueDate' | 'dueWeek'>

/**
 * Due by today: overdue or due today. What the app badge counts and what "All
 * done for today" waits on. A task planned for this week isn't due yet; one
 * whose week has already ended is overdue.
 */
export function dueByToday(t: Dated, today: string): boolean {
  const bucket = bucketFor(t, today)
  return bucket === 'overdue' || bucket === 'today'
}

/**
 * Today: what's due by today, plus the tasks planned for this week as a whole.
 * Any day of their week will do for those, so Today lists them all week, under
 * This week, without counting them as due.
 */
export function onToday(t: Dated, today: string): boolean {
  if (dueByToday(t, today)) return true
  return !t.dueDate && t.dueWeek === startOfWeek(today)
}

/** Upcoming: due today or later, plus anything planned for this week or a later one. */
export function dueFrom(t: Dated, today: string): boolean {
  if (t.dueDate) return t.dueDate >= today
  return !!t.dueWeek && t.dueWeek >= startOfWeek(today)
}
