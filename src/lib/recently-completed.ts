// Tasks ticked off a moment ago. Most screens hide closed tasks, so without this
// a ticked row would unmount on the spot: the check animation would never play,
// and a mis-tap would vanish before you saw it. Screens let these ids through
// their filter for a short grace period ('shown'), then the row collapses
// ('leaving') and the id drops out.
//
// A tiny external store rather than React state, because the tick comes from
// wherever the task is (a row, a menu, a swipe) and every screen reads it.
import type { Task, TaskStatus } from './types'

export type GracePhase = 'shown' | 'leaving'

/**
 * One task's grace period: how far through it is, and the status the tick
 * replaced. A screen that sections rows by status (Today's "In progress") needs
 * `from` to keep a just-ticked row in the section it was ticked from, instead
 * of having it jump out the moment the status changes.
 */
export interface Grace {
  phase: GracePhase
  from: TaskStatus
}

export const GRACE_MS = 1000
export const COLLAPSE_MS = 200
// The row's fold ends the grace period (finishCollapse). This is for when no fold
// runs: a row that isn't mounted, or a tab in the background.
export const COLLAPSE_TIMEOUT_MS = 1000

let phases: ReadonlyMap<string, Grace> = new Map()
const timers = new Map<string, ReturnType<typeof setTimeout>[]>()
const listeners = new Set<() => void>()

function publish(next: ReadonlyMap<string, Grace>) {
  phases = next
  for (const l of listeners) l()
}

function clearTimers(id: string) {
  for (const t of timers.get(id) ?? []) clearTimeout(t)
  timers.delete(id)
}

export function markCompleted(id: string, from: TaskStatus): void {
  clearTimers(id)
  publish(new Map(phases).set(id, { phase: 'shown', from }))
  timers.set(id, [
    setTimeout(() => {
      publish(new Map(phases).set(id, { phase: 'leaving', from }))
      timers.set(id, [setTimeout(() => forgetCompleted(id), COLLAPSE_TIMEOUT_MS)])
    }, GRACE_MS),
  ])
}

// The row finished folding away, however long that took to start: a slow render
// no longer eats the fold.
export function finishCollapse(id: string): void {
  if (phases.get(id)?.phase === 'leaving') forgetCompleted(id)
}

// Reopened (or undone) inside the grace period: stop the countdown.
export function forgetCompleted(id: string): void {
  clearTimers(id)
  if (!phases.has(id)) return
  const next = new Map(phases)
  next.delete(id)
  publish(next)
}

export function subscribeCompleted(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getCompleted(): ReadonlyMap<string, Grace> {
  return phases
}

// A screen's list: the tasks that `belong` on it, open ones plus any closed one
// it keeps (`keepClosed`, e.g. Show completed), with just-ticked tasks let back
// in. `leaving` holds the ones that are only there for the grace period and are
// now collapsing out.
//
// `belongs` is handed the status the tick replaced, so a section keyed on
// status can judge a row by where it was a second ago rather than where the
// tick just put it. Screens that don't care ignore the argument.
export function withGrace(
  tasks: Task[],
  belongs: (t: Task, from?: TaskStatus) => boolean,
  recent: ReadonlyMap<string, Grace>,
  keepClosed: (t: Task) => boolean = () => false,
): { list: Task[]; leaving: ReadonlySet<string> } {
  const leaving = new Set<string>()
  const list = tasks.filter((t) => {
    const grace = recent.get(t.id)
    if (!belongs(t, grace?.from)) return false
    if (!t.completed || keepClosed(t)) return true
    if (grace?.phase === 'leaving') leaving.add(t.id)
    return grace !== undefined
  })
  return { list, leaving }
}
