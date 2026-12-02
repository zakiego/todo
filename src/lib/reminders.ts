// When a task's reminders are due, in real time. Tasks store wall-clock dates
// and times ("2026-09-21", "07:00") with no timezone, because that's what a
// to-do app means by a due date, so turning one into an instant needs the
// account's timezone, which only the server knows. Pure and clock-free, so the
// awkward parts (DST, a due date with no time) are testable.
import type { Reminder, Task } from './types'

/** The time of day a reminder lands on when the task has a date but no time. */
export const DEFAULT_REMINDER_TIME = '09:00'

/** How far a wall clock in `tz` is from UTC at a given instant, in ms. */
function offsetAt(tz: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0')
  // Intl gives hour 24 for midnight in some engines; 24 % 24 is the same instant.
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))
  return asUtc - utcMs
}

/**
 * The instant a wall-clock date and time happen in a timezone.
 * "2026-09-21" + "07:00" in Asia/Makassar is 2026-09-20T23:00Z.
 */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0)
  // The offset at the guessed instant is usually right; around a DST change the
  // corrected instant can land on the other side of it, so check once more.
  const first = guess - offsetAt(tz, guess)
  const second = guess - offsetAt(tz, first)
  return second
}

/** The instant a reminder should fire, or null if it can't be placed. */
export function reminderTime(
  task: Pick<Task, 'dueDate' | 'dueTime'>,
  reminder: Reminder,
  tz: string,
): number | null {
  if (reminder.type === 'absolute') {
    // A plain local time ("…T07:00:00") means that time where the user is; with
    // an offset or a Z it's already an instant.
    const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(reminder.at)
    if (local) {
      const [date, time] = reminder.at.split('T')
      return zonedToUtc(date, time.slice(0, 5), tz)
    }
    const parsed = Date.parse(reminder.at)
    return Number.isNaN(parsed) ? null : parsed
  }
  // Relative reminders hang off the due date; an undated task has nothing to
  // count back from.
  if (!task.dueDate) return null
  const due = zonedToUtc(task.dueDate, task.dueTime ?? DEFAULT_REMINDER_TIME, tz)
  return due - reminder.minutesBefore * 60_000
}

/** Every instant a task's reminders are due, oldest first. */
export function reminderTimes(task: Pick<Task, 'dueDate' | 'dueTime' | 'reminders'>, tz: string): number[] {
  return task.reminders
    .map((r) => reminderTime(task, r, tz))
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b)
}

/** What a reminder says on the lock screen. */
export function reminderBody(task: Pick<Task, 'dueDate' | 'dueTime'>, tz: string, now: number): string {
  if (!task.dueDate) return 'Reminder'
  const due = zonedToUtc(task.dueDate, task.dueTime ?? DEFAULT_REMINDER_TIME, tz)
  const minutes = Math.round((due - now) / 60_000)
  if (minutes <= 0) return task.dueTime ? `Due at ${task.dueTime}` : 'Due today'
  if (minutes < 60) return `Due in ${minutes} min`
  if (minutes < 24 * 60) return `Due in ${Math.round(minutes / 60)} h`
  return `Due in ${Math.round(minutes / (24 * 60))} days`
}

/** The presets the editor offers, in minutes before the due time. */
export const REMINDER_PRESETS = [
  { minutes: 0, label: 'At the time it is due' },
  { minutes: 10, label: '10 minutes before' },
  { minutes: 30, label: '30 minutes before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 24 * 60, label: '1 day before' },
] as const

/** A short label for the editor's chip. */
export function reminderLabel(reminders: Reminder[]): string | null {
  const first = reminders[0]
  if (!first) return null
  if (first.type === 'absolute') return 'Reminder'
  const preset = REMINDER_PRESETS.find((p) => p.minutes === first.minutesBefore)
  if (preset) return first.minutesBefore === 0 ? 'On time' : preset.label.replace(' before', '')
  return `${first.minutesBefore} min`
}
