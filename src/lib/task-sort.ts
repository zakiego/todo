// Canonical agenda ordering for tasks, the single source of truth shared by the
// server (services/tasks.ts sorts D1 rows) and the client (the TanStack DB live
// query re-applies it, since differential dataflow doesn't preserve the source
// order for free). Pure and Task-only so it's safe to import on both sides.
import { PRIORITY_META } from './constants'
import { addDays } from './date'
import type { Task } from './types'

// The day a task sorts on: its due date, or for a task planned for a whole week
// that week's Sunday, so it lands after the week's dated tasks.
function dueAnchor(t: Task): string | null {
  return t.dueDate ?? (t.dueWeek ? addDays(t.dueWeek, 6) : null)
}

// Lifecycle tier, ahead of every sort key: what you're working on right now
// floats to the top, then the rest of the open ones, then anything closed.
function compareTier(a: Task, b: Task): number {
  if (a.completed !== b.completed) return a.completed ? 1 : -1
  const wa = a.status === 'in_progress'
  const wb = b.status === 'in_progress'
  return wa === wb ? 0 : wa ? -1 : 1
}

// In progress first, then the rest of the incomplete ones, then by due date (a
// week sorting as its Sunday, after that day's dated tasks), then time, then
// manual rank, then age.
export function compareTasks(a: Task, b: Task): number {
  const tier = compareTier(a, b)
  if (tier !== 0) return tier
  const da = dueAnchor(a)
  const db = dueAnchor(b)
  if (da !== db) {
    if (!da) return 1
    if (!db) return -1
    return da < db ? -1 : 1
  }
  if (!a.dueWeek !== !b.dueWeek) return a.dueWeek ? 1 : -1
  if (a.dueTime !== b.dueTime) {
    if (!a.dueTime) return 1
    if (!b.dueTime) return -1
    return a.dueTime < b.dueTime ? -1 : 1
  }
  if (a.position !== b.position) return a.position - b.position
  return a.createdAt - b.createdAt
}

// User-selectable list orderings (the screens' View menu). 'default' is the
// canonical agenda order above.
export type TaskSortKey = 'default' | 'dueDate' | 'priority' | 'title' | 'created'
export type TaskSortDir = 'asc' | 'desc'

/**
 * Comparator for a view's sort choice. In-progress tasks always rise to the
 * top, completed ones always sink to the bottom, and unscheduled tasks always
 * sort after scheduled ones (regardless of direction); ties fall back to the
 * canonical agenda order.
 */
export function makeTaskComparator(sortBy: TaskSortKey, sortDir: TaskSortDir): (a: Task, b: Task) => number {
  if (sortBy === 'default') return compareTasks
  const sign = sortDir === 'desc' ? -1 : 1
  return (a, b) => {
    const tier = compareTier(a, b)
    if (tier !== 0) return tier
    if (sortBy === 'dueDate') {
      const da = dueAnchor(a)
      const db = dueAnchor(b)
      if (!da !== !db) return da ? -1 : 1
      if (da !== db) return sign * (da! < db! ? -1 : 1)
      if (!a.dueWeek !== !b.dueWeek) return sign * (a.dueWeek ? 1 : -1)
      if (a.dueTime !== b.dueTime) {
        if (!a.dueTime !== !b.dueTime) return a.dueTime ? -1 : 1
        return sign * (a.dueTime! < b.dueTime! ? -1 : 1)
      }
    } else {
      const d =
        sortBy === 'priority'
          ? PRIORITY_META[a.priority].rank - PRIORITY_META[b.priority].rank
          : sortBy === 'title'
            ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
            : a.createdAt - b.createdAt
      if (d !== 0) return sign * d
    }
    return compareTasks(a, b)
  }
}
