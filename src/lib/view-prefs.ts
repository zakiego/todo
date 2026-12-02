// Per-view list display preferences (the View menu): how a screen groups and
// sorts its tasks. Client-only, persisted to localStorage per view id, so each
// screen (and each project) remembers its own setup. 'default' defers to the
// screen's built-in smart grouping/ordering.
import type { TaskSortDir, TaskSortKey } from './task-sort'

export type TaskGroupKey = 'default' | 'date' | 'project' | 'priority' | 'tag' | 'none'
/** A second level inside each group ("Project, then due date"). 'none' = flat. */
export type TaskSubGroupKey = 'none' | 'date' | 'project' | 'priority' | 'tag'

export interface ViewPrefs {
  groupBy: TaskGroupKey
  subGroupBy: TaskSubGroupKey
  sortBy: TaskSortKey
  sortDir: TaskSortDir
  /** Include already-completed tasks in the list (screens that hide them by default). */
  showCompleted: boolean
  /** Only one project's tasks (with its sub-projects), 'inbox' for none, null for all. */
  projectId: string | null
}

export const DEFAULT_VIEW_PREFS: ViewPrefs = {
  groupBy: 'default',
  subGroupBy: 'none',
  sortBy: 'default',
  sortDir: 'asc',
  showCompleted: false,
  projectId: null,
}

// The direction users mean when they first pick a sort key ("Priority" =
// highest first, "Date added" = newest first).
export const SORT_DEFAULT_DIR: Record<TaskSortKey, TaskSortDir> = {
  default: 'asc',
  dueDate: 'asc',
  priority: 'desc',
  title: 'asc',
  created: 'desc',
}

const GROUP_KEYS: TaskGroupKey[] = ['default', 'date', 'project', 'priority', 'tag', 'none']
const SUB_GROUP_KEYS: TaskSubGroupKey[] = ['none', 'date', 'project', 'priority', 'tag']
const SORT_KEYS: TaskSortKey[] = ['default', 'dueDate', 'priority', 'title', 'created']

const storageKey = (viewId: string) => `todo:view:${viewId}`

export function isDefaultViewPrefs(prefs: ViewPrefs): boolean {
  return (
    prefs.groupBy === 'default' &&
    prefs.subGroupBy === 'none' &&
    prefs.sortBy === 'default' &&
    !prefs.showCompleted &&
    prefs.projectId === null
  )
}

export function readViewPrefs(viewId: string): ViewPrefs {
  if (typeof window === 'undefined') return DEFAULT_VIEW_PREFS
  try {
    const raw = window.localStorage.getItem(storageKey(viewId))
    if (!raw) return DEFAULT_VIEW_PREFS
    const parsed = JSON.parse(raw) as Partial<ViewPrefs>
    return {
      groupBy: GROUP_KEYS.includes(parsed.groupBy!) ? parsed.groupBy! : 'default',
      subGroupBy: SUB_GROUP_KEYS.includes(parsed.subGroupBy!) ? parsed.subGroupBy! : 'none',
      sortBy: SORT_KEYS.includes(parsed.sortBy!) ? parsed.sortBy! : 'default',
      sortDir: parsed.sortDir === 'desc' ? 'desc' : 'asc',
      showCompleted: parsed.showCompleted === true,
      projectId: typeof parsed.projectId === 'string' && parsed.projectId ? parsed.projectId : null,
    }
  } catch {
    return DEFAULT_VIEW_PREFS
  }
}

export function writeViewPrefs(viewId: string, prefs: ViewPrefs): void {
  if (typeof window === 'undefined') return
  try {
    if (isDefaultViewPrefs(prefs)) window.localStorage.removeItem(storageKey(viewId))
    else window.localStorage.setItem(storageKey(viewId), JSON.stringify(prefs))
  } catch {
    // Private mode / quota, the view still works, it just won't stick.
  }
}

// One copy per view for the whole app, so a screen and whatever reads its view
// (the screen context, for where a new task goes) change together.
const cache = new Map<string, ViewPrefs>()
const listeners = new Set<() => void>()

export function subscribeViewPrefs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getViewPrefs(viewId: string): ViewPrefs {
  let prefs = cache.get(viewId)
  if (!prefs) {
    prefs = readViewPrefs(viewId)
    if (typeof window !== 'undefined') cache.set(viewId, prefs)
  }
  return prefs
}

export function setViewPrefs(viewId: string, prefs: ViewPrefs): void {
  cache.set(viewId, prefs)
  writeViewPrefs(viewId, prefs)
  for (const l of listeners) l()
}

// Collapsed group sections, stored per view + group mode so each grouping
// keeps its own set ('today' × 'priority' vs 'today' × 'bucket', …).
const collapsedKey = (viewId: string, mode: string) => `todo:collapsed:${viewId}:${mode}`

// A group stays collapsed while it's off screen, so an Overdue emptied by "Move
// to today" comes back collapsed the next time something is overdue. Past days
// and deleted projects pile up that way, so past this many the oldest go.
export const MAX_COLLAPSED = 100

/** `collapsed` with each of `groupKeys` collapsed (or expanded), every other key kept. */
export function withCollapsed(collapsed: Iterable<string>, groupKeys: readonly string[], collapse: boolean): string[] {
  const next = new Set(collapsed)
  for (const key of groupKeys) {
    if (collapse) next.add(key)
    else next.delete(key)
  }
  return [...next].slice(-MAX_COLLAPSED)
}

export function readCollapsedGroups(viewId: string, mode: string): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(collapsedKey(viewId, mode))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

export function writeCollapsedGroups(viewId: string, mode: string, keys: string[]): void {
  if (typeof window === 'undefined') return
  try {
    if (keys.length === 0) window.localStorage.removeItem(collapsedKey(viewId, mode))
    else window.localStorage.setItem(collapsedKey(viewId, mode), JSON.stringify(keys))
  } catch {
    // Private mode / quota, collapsing still works, it just won't stick.
  }
}
