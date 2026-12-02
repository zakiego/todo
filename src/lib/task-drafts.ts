// What's been typed into the task editor but not saved yet. It's kept in
// localStorage on every change, so closing the editor, a reload, a closed tab or
// iOS clearing the app from memory doesn't lose it: opening the same editor again
// (New task, or that task) brings it back. There's one draft for a new task and
// one per task being edited.
//
// A new task's draft is the whole form, so it comes back exactly as it was left.
// An edit's draft is only the fields that changed, laid over the task as it is
// now, so a change made elsewhere since (in Claude, say) isn't undone by a field
// nobody touched here.
//
// The store is per account and goes on sign-out, like the task snapshot in
// collections.ts. It also remembers which editor was on screen, so a page that
// went away mid-edit can put it back.
import { PRIORITY_OPTIONS } from './constants'
import { FREQUENCIES, type Frequency } from './recurrence'
import type { Priority, Reminder, Task } from './types'

/** The draft key of the New task editor. An edit's key is its task id. */
export const NEW_TASK_DRAFT = 'new'

/** A tag made in the editor's tag picker. It's created when the task is saved. */
export interface NewTag {
  id: string
  name: string
  projectId: string | null
}

/** Everything the editor's form holds that a draft brings back. */
export interface TaskFormValues {
  title: string
  notes: string
  dueDate: string | null
  dueWeek: string | null
  dueTime: string | null
  priority: Priority
  projectId: string | null
  /** The tags picked, new ones' ids included. */
  tagIds: string[]
  /** Tags made in the picker that the save will create. */
  newTags: NewTag[]
  reminders: Reminder[]
  /** A new task only: repeating makes a recurring rule instead. */
  repeat: Frequency | 'none'
  /** A new task only: the keys of the title matches whose chips were dismissed. */
  dismissed: string[]
}

export type TaskDraft = Partial<TaskFormValues>

const FIELDS: (keyof TaskFormValues)[] = [
  'title',
  'notes',
  'dueDate',
  'dueWeek',
  'dueTime',
  'priority',
  'projectId',
  'tagIds',
  'newTags',
  'reminders',
  'repeat',
  'dismissed',
]

// Where the form starts: the task as saved, or a blank one with what the screen
// fills in (Today's date, the project or the tag on show).
export function formValues(
  task?: Task | null,
  defaults?: {
    dueDate?: string | null
    dueWeek?: string | null
    projectId?: string | null
    tagIds?: string[]
  },
): TaskFormValues {
  return {
    title: task?.title ?? '',
    notes: task?.notes ?? '',
    dueDate: task?.dueDate ?? defaults?.dueDate ?? null,
    dueWeek: task?.dueWeek ?? defaults?.dueWeek ?? null,
    dueTime: task?.dueTime ?? null,
    priority: task?.priority ?? 'none',
    projectId: task?.projectId ?? defaults?.projectId ?? null,
    tagIds: task?.tagIds ?? defaults?.tagIds ?? [],
    newTags: [],
    reminders: task?.reminders ?? [],
    repeat: 'none',
    dismissed: [],
  }
}

// Flat values and small arrays of them, so their JSON is a fair comparison.
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// What's worth keeping, or null when there's nothing. A new task needs a title
// or notes: a date or a flag on its own takes one tap to set again. An edit
// keeps the fields that differ from `base`, the task as it was opened.
export function draftOf(values: TaskFormValues, base: TaskFormValues, isNew: boolean): TaskDraft | null {
  if (isNew) return values.title.trim() || values.notes.trim() ? values : null
  const changed = FIELDS.filter((k) => !same(values[k], base[k]))
  return changed.length ? (Object.fromEntries(changed.map((k) => [k, values[k]])) as TaskDraft) : null
}

// A saved draft laid over where the form starts. `restored` is whether it brings
// anything back.
export function restoreDraft(
  base: TaskFormValues,
  draft: TaskDraft | null,
  isNew: boolean,
): { values: TaskFormValues; restored: boolean } {
  const values = { ...base, ...draft }
  return { values, restored: draftOf(values, base, isNew) !== null }
}

// ---- Storage ----

const STORAGE_KEY = 'todo:drafts'
// One left alone this long was given up on.
const MAX_AGE = 30 * 24 * 60 * 60_000

interface Store {
  /** The user the drafts belong to. Another account on this device starts empty. */
  owner: string
  /** The editor on screen, if any: NEW_TASK_DRAFT or a task id. */
  open: string | null
  drafts: Record<string, { fields: TaskDraft; savedAt: number }>
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isString = (v: unknown): v is string => typeof v === 'string'
const isStrings = (v: unknown) => Array.isArray(v) && v.every(isString)
const isDay = (v: unknown) => v === null || (isString(v) && /^\d{4}-\d{2}-\d{2}$/.test(v))
const isNewTag = (v: unknown) =>
  isRecord(v) && isString(v.id) && isString(v.name) && (v.projectId === null || isString(v.projectId))
const isReminder = (v: unknown) =>
  isRecord(v) &&
  ((v.type === 'relative' && typeof v.minutesBefore === 'number') || (v.type === 'absolute' && isString(v.at)))

// What each stored field has to look like. One that doesn't (a deploy changed
// its shape, say) is dropped, and the form's own value stands in for it.
const VALID: Record<keyof TaskFormValues, (v: unknown) => boolean> = {
  title: isString,
  notes: isString,
  dueDate: isDay,
  dueWeek: isDay,
  dueTime: (v) => v === null || (isString(v) && /^\d{2}:\d{2}$/.test(v)),
  priority: (v) => PRIORITY_OPTIONS.includes(v as Priority),
  projectId: (v) => v === null || isString(v),
  tagIds: isStrings,
  newTags: (v) => Array.isArray(v) && v.every(isNewTag),
  reminders: (v) => Array.isArray(v) && v.every(isReminder),
  repeat: (v) => v === 'none' || FREQUENCIES.includes(v as Frequency),
  dismissed: isStrings,
}

function validFields(raw: unknown): TaskDraft | null {
  if (!isRecord(raw)) return null
  const kept = FIELDS.filter((k) => k in raw && VALID[k](raw[k]))
  return kept.length ? (Object.fromEntries(kept.map((k) => [k, raw[k]])) as TaskDraft) : null
}

function read(owner: string): Store {
  const empty: Store = { owner, open: null, drafts: {} }
  if (typeof window === 'undefined') return empty
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!isRecord(parsed) || parsed.owner !== owner) return empty
    const drafts: Store['drafts'] = {}
    for (const [key, entry] of Object.entries(isRecord(parsed.drafts) ? parsed.drafts : {})) {
      if (!isRecord(entry) || typeof entry.savedAt !== 'number') continue
      if (Date.now() - entry.savedAt > MAX_AGE) continue
      const fields = validFields(entry.fields)
      if (fields) drafts[key] = { fields, savedAt: entry.savedAt }
    }
    return { owner, open: isString(parsed.open) ? parsed.open : null, drafts }
  } catch {
    return empty
  }
}

function write(store: Store): void {
  if (typeof window === 'undefined') return
  try {
    if (!store.open && !Object.keys(store.drafts).length) window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Private mode or over quota: the editor still works, it just won't remember.
  }
}

export function readDraft(owner: string, key: string): TaskDraft | null {
  return read(owner).drafts[key]?.fields ?? null
}

/** Keep a draft, or with null let it go. */
export function writeDraft(owner: string, key: string, draft: TaskDraft | null): void {
  const store = read(owner)
  if (draft) store.drafts[key] = { fields: draft, savedAt: Date.now() }
  else if (key in store.drafts) delete store.drafts[key]
  else return
  write(store)
}

/** The editor that was on screen when the page last went away. */
export function readOpenEditor(owner: string): string | null {
  return read(owner).open
}

export function writeOpenEditor(owner: string, key: string | null): void {
  const store = read(owner)
  if (store.open === key) return
  store.open = key
  write(store)
}

// Sign-out: the drafts are task content, so they don't stay on the device.
export function clearDrafts(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is blocked, so nothing was stored.
  }
}
