// What the Focus timer adds up to: today against the daily goal, the streak of
// days that met it, the last seven days, and where the time went. Pure, over
// the sessions and a moment, so midnight and a streak's edges are testable.
//
// A session belongs to the local day it started on, all of it: one that runs
// past midnight counts for the day before. Only focus counts, never a break,
// and a live session counts what it has so far.
import { FOCUS_WINDOW_DAYS } from './constants'
import { addDays, toISODate } from './date'
import { focusedSecondsAt, isOnTask } from './focus'
import type { FocusSession } from './types'

/** The local calendar day an instant falls on, "YYYY-MM-DD". */
export const dayOf = (ms: number) => toISODate(new Date(ms))

/** Which history a screen shows: Focus's, or the Timer's. */
export type HistoryKind = 'focus' | 'timer'

/**
 * Whether a session is listed in that history: finished, and of its kind.
 * Focus's also lists the Timer runs that took the scratchpad, for their notes.
 */
export function inHistory(s: FocusSession, kind: HistoryKind): boolean {
  if (s.endedAt === null) return false
  if (s.kind === kind) return true
  return kind === 'focus' && s.kind === 'timer' && s.notes.trim() !== ''
}

/** Seconds per local day, focus by default, or the Timer's runs. */
export function secondsByDay(sessions: FocusSession[], now: number, kind: HistoryKind = 'focus'): Map<string, number> {
  const byDay = new Map<string, number>()
  for (const s of sessions) {
    if (s.kind !== kind) continue
    const day = dayOf(s.startedAt)
    byDay.set(day, (byDay.get(day) ?? 0) + focusedSecondsAt(s, now))
  }
  return byDay
}

export interface DayTotal {
  day: string
  seconds: number
}

/** The seven days ending on `today`, oldest first. */
export function lastSevenDays(byDay: Map<string, number>, today: string): DayTotal[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6)
    return { day, seconds: byDay.get(day) ?? 0 }
  })
}

/**
 * Days in a row that met the goal, counting back from today. Today joins once
 * it's met, and until it's over an unmet today doesn't break the run: it just
 * isn't counted yet.
 */
export function streak(byDay: Map<string, number>, today: string, goalSeconds: number): number {
  const met = (day: string) => (byDay.get(day) ?? 0) >= goalSeconds
  let days = met(today) ? 1 : 0
  for (let day = addDays(today, -1); met(day); day = addDays(day, -1)) days++
  return days
}

/**
 * A streak as it reads. The app only holds so many days of sessions, so a run
 * that reaches back that far may well be longer.
 */
export function streakLabel(days: number): string {
  if (days >= FOCUS_WINDOW_DAYS - 1) return `${FOCUS_WINDOW_DAYS}+ days`
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

export interface TaskTotal {
  /** The task, or null for sessions that only had a label. */
  taskId: string | null
  /** The task's title when it was picked, or the label. */
  label: string
  seconds: number
  sessions: number
}

/**
 * Where the time went since `since`: focus per task, most first. A session on
 * several tasks counts in full for each of them. Sessions on a free label
 * group by its words; ones with neither aren't anyone's.
 */
export function topTasks(sessions: FocusSession[], since: number, now: number, limit = 3): TaskTotal[] {
  const totals = new Map<string, TaskTotal>()
  for (const s of sessions) {
    if (s.kind !== 'focus' || s.startedAt < since) continue
    const label = s.label.trim()
    const shares: [string, string | null, string][] = s.tasks.length
      ? s.tasks.map((t) => [t.id, t.id, t.title])
      : label
        ? [[`label:${label.toLowerCase()}`, null, label]]
        : []
    const seconds = focusedSecondsAt(s, now)
    for (const [key, taskId, title] of shares) {
      const t = totals.get(key) ?? { taskId, label: title, seconds: 0, sessions: 0 }
      t.seconds += seconds
      t.sessions++
      totals.set(key, t)
    }
  }
  return [...totals.values()].sort((a, b) => b.seconds - a.seconds).slice(0, limit)
}

/** All the focus one task has had, for its editor: time and session count. */
export function taskFocus(sessions: FocusSession[], taskId: string, now: number): { seconds: number; sessions: number } {
  let seconds = 0
  let count = 0
  for (const s of sessions) {
    if (s.kind !== 'focus' || !isOnTask(s, taskId)) continue
    seconds += focusedSecondsAt(s, now)
    count++
  }
  return { seconds, sessions: count }
}
