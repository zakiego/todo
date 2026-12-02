// The changes feed behind GET /api/v1/changes: every task, project and
// tombstone (a hard delete, see tombstones.ts) as one stream ordered by
// (updatedAt, id), paged with an opaque cursor. Recall polls it to turn
// finished work into memories.
//
// listChanges reads the records; listFeed turns each into one of Recall's
// generic feed items, an `event`, so Recall needs no Todo code. A finished
// task, a started project and an archived project are lines in the day's
// "Todo" digest. Anything else (an open task, a delete) takes its line back.
import { and, asc, eq, gt, lt, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import type { DB } from '@/db'
import { deletedRecords, projects, tags, taskTags, tasks } from '@/db/schema'
import { inIds } from './tasks'
import { appUrl } from '@/lib/app-paths'

export const CHANGES_LIMIT_DEFAULT = 100
export const CHANGES_LIMIT_MAX = 200

// Timestamps are stored in whole seconds, so a write in the current second
// could still land behind a cursor already handed out for that second. Rows
// from the last few seconds wait for the next poll instead.
export const SETTLE_MS = 5000

/** One task or project as it is now, before it becomes a feed item. */
export interface RecordChange {
  kind: 'task' | 'project'
  id: string
  /** ISO 8601, UTC. */
  updatedAt: string
  /** Absolute link to the record in Todo's UI. */
  url: string
  deleted: boolean
  data: TaskChangeData | ProjectChangeData | Record<string, never>
}

export interface TaskChangeData {
  title: string
  /** 'open' | 'in_progress' | 'done' | 'cancelled' */
  status: string
  projectId: string | null
  projectName: string | null
  /** YYYY-MM-DD. Null for an unscheduled task or one planned for a whole week. */
  dueDate: string | null
  /** ISO 8601, UTC. Set only while the task is done. */
  completedAt: string | null
  tags: string[]
  notes: string | null
}

export interface ProjectChangeData {
  name: string
  /** 'active' | 'archived' */
  status: string
  /** Projects here don't complete, so this is always null. */
  completedAt: string | null
  /** ISO 8601, UTC. */
  createdAt: string
}

export interface RecordsPage {
  items: RecordChange[]
  nextCursor: string | null
  hasMore: boolean
}

/** A Recall feed item: always an `event`, one line in the day's digest. */
export interface FeedItem {
  kind: 'event'
  id: string
  /** ISO 8601, UTC. */
  updatedAt: string
  url: string
  /** True when the record has no line: deleted, or a task that isn't done. */
  deleted: boolean
  data: FeedEventData | Record<string, never>
}

export interface FeedEventData {
  group: string
  title: string
  note: string
  /** ISO 8601, UTC: when it happened. */
  at: string
  text: string
}

export interface ChangesPage {
  items: FeedItem[]
  nextCursor: string | null
  hasMore: boolean
}

export const FEED_GROUP = 'activity'
const FEED_TITLE = 'Todo'
const FEED_NOTE = 'Tasks finished and projects started or archived in Todo, the to-do app.'

/**
 * One record as a Recall event. A done task's line sits at its completedAt,
 * an active project's at its creation, an archived one's at its last change.
 */
export function toFeedItem(r: RecordChange): FeedItem {
  const none = { kind: 'event' as const, id: r.id, updatedAt: r.updatedAt, url: r.url, deleted: true, data: {} }
  if (r.deleted) return none
  const line = (at: string, text: string): FeedItem => ({
    kind: 'event',
    id: r.id,
    updatedAt: r.updatedAt,
    url: r.url,
    deleted: false,
    data: { group: FEED_GROUP, title: FEED_TITLE, note: FEED_NOTE, at, text: `${text} ${r.url}` },
  })
  if (r.kind === 'project') {
    const p = r.data as ProjectChangeData
    return p.status === 'archived'
      ? line(r.updatedAt, `Archived project "${p.name}".`)
      : line(p.createdAt, `Started project "${p.name}".`)
  }
  const t = r.data as TaskChangeData
  if (t.status !== 'done' || !t.completedAt) return none
  const where = t.projectName ? ` in ${t.projectName}` : ''
  const tags = t.tags.length ? ` Tags: ${t.tags.join(', ')}.` : ''
  return line(t.completedAt, `Finished "${t.title}"${where}.${tags}`)
}

/** The feed Recall reads: listChanges, each record as a feed item. */
export async function listFeed(db: DB, userId: string, opts: ListChangesOptions): Promise<ChangesPage> {
  const page = await listChanges(db, userId, opts)
  return { ...page, items: page.items.map(toFeedItem) }
}

export interface Cursor {
  at: Date
  id: string
}

const toBase64Url = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

const fromBase64Url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

/** base64url of `${updatedAt}|${id}`, updatedAt being the item's ISO string. */
export function encodeCursor(updatedAt: string, id: string): string {
  return toBase64Url(`${updatedAt}|${id}`)
}

/** The cursor's position, or null when it isn't one this feed handed out. */
export function decodeCursor(cursor: string): Cursor | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null
  let raw: string
  try {
    raw = fromBase64Url(cursor)
  } catch {
    return null
  }
  const bar = raw.indexOf('|')
  if (bar === -1) return null
  const iso = raw.slice(0, bar)
  const id = raw.slice(bar + 1)
  if (!ISO_UTC.test(iso) || !id || id.length > 200) return null
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? null : { at, id }
}

export interface ListChangesOptions {
  /** The raw cursor from the request, already checked with decodeCursor. */
  cursor?: string | null
  limit?: number
  /** Origin the item links point at, e.g. https://todo.zakiego.com. */
  baseUrl: string
  /** For tests: the clock the settle window is measured from. */
  now?: Date
}

// Rows strictly after the cursor in (updatedAt, id) order.
function afterCursor(at: AnySQLiteColumn, id: AnySQLiteColumn, cursor: Cursor | null): SQL | undefined {
  if (!cursor) return undefined
  return or(gt(at, cursor.at), and(eq(at, cursor.at), gt(id, cursor.id)))
}

type Entry =
  | { source: 'task'; at: Date; id: string }
  | { source: 'project'; at: Date; id: string; name: string; archived: boolean; createdAt: Date }
  | { source: 'deleted'; at: Date; id: string; kind: 'task' | 'project' }

const byPosition = (a: Entry, b: Entry) =>
  a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export async function listChanges(db: DB, userId: string, opts: ListChangesOptions): Promise<RecordsPage> {
  const limit = opts.limit ?? CHANGES_LIMIT_DEFAULT
  const inputCursor = opts.cursor || null
  const cursor = inputCursor ? decodeCursor(inputCursor) : null
  if (inputCursor && !cursor) throw new Error('Invalid cursor')
  const nowMs = (opts.now ?? new Date()).getTime()
  const settled = new Date(Math.floor(nowMs / 1000) * 1000 - SETTLE_MS)
  const base = opts.baseUrl.replace(/\/+$/, '')

  // Each source's first limit+1 rows hold every row of the merged page plus
  // the one that says whether there's more.
  const [taskRows, projectRows, deletedRows] = await Promise.all([
    db
      .select({ id: tasks.id, at: tasks.updatedAt })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), afterCursor(tasks.updatedAt, tasks.id, cursor), lt(tasks.updatedAt, settled)))
      .orderBy(asc(tasks.updatedAt), asc(tasks.id))
      .limit(limit + 1),
    db
      .select({
        id: projects.id,
        at: projects.updatedAt,
        name: projects.name,
        archived: projects.archived,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .where(
        and(
          eq(projects.userId, userId),
          afterCursor(projects.updatedAt, projects.id, cursor),
          lt(projects.updatedAt, settled),
        ),
      )
      .orderBy(asc(projects.updatedAt), asc(projects.id))
      .limit(limit + 1),
    db
      .select({ id: deletedRecords.id, at: deletedRecords.deletedAt, kind: deletedRecords.kind })
      .from(deletedRecords)
      .where(
        and(
          eq(deletedRecords.userId, userId),
          afterCursor(deletedRecords.deletedAt, deletedRecords.id, cursor),
          lt(deletedRecords.deletedAt, settled),
        ),
      )
      .orderBy(asc(deletedRecords.deletedAt), asc(deletedRecords.id))
      .limit(limit + 1),
  ])

  const merged: Entry[] = [
    ...taskRows.map((r) => ({ source: 'task' as const, at: r.at, id: r.id })),
    ...projectRows.map((r) => ({ source: 'project' as const, ...r })),
    ...deletedRows.map((r) => ({
      source: 'deleted' as const,
      at: r.at,
      id: r.id,
      kind: r.kind === 'project' ? ('project' as const) : ('task' as const),
    })),
  ].sort(byPosition)
  const page = merged.slice(0, limit)
  const hasMore = merged.length > limit

  const taskIds = page.filter((e) => e.source === 'task').map((e) => e.id)
  const taskData = await loadTaskData(db, userId, taskIds)
  const taskUrl = (id: string) => `${appUrl(base, '/')}?task=${encodeURIComponent(id)}`
  const projectUrl = (id: string) => appUrl(base, `/projects/${encodeURIComponent(id)}`)

  const items: RecordChange[] = []
  for (const e of page) {
    const updatedAt = e.at.toISOString()
    if (e.source === 'deleted') {
      const url = e.kind === 'task' ? taskUrl(e.id) : projectUrl(e.id)
      items.push({ kind: e.kind, id: e.id, updatedAt, url, deleted: true, data: {} })
    } else if (e.source === 'project') {
      const data: ProjectChangeData = {
        name: e.name,
        status: e.archived ? 'archived' : 'active',
        completedAt: null,
        createdAt: e.createdAt.toISOString(),
      }
      items.push({ kind: 'project', id: e.id, updatedAt, url: projectUrl(e.id), deleted: false, data })
    } else {
      const data = taskData.get(e.id)
      // Deleted between the two reads: its tombstone comes on a later page.
      if (!data) continue
      items.push({ kind: 'task', id: e.id, updatedAt, url: taskUrl(e.id), deleted: false, data })
    }
  }

  const last = page.at(-1)
  return {
    items,
    nextCursor: last ? encodeCursor(last.at.toISOString(), last.id) : inputCursor,
    hasMore,
  }
}

// The page's tasks with their project names and tag names, in three reads.
async function loadTaskData(db: DB, userId: string, ids: string[]): Promise<Map<string, TaskChangeData>> {
  const out = new Map<string, TaskChangeData>()
  if (!ids.length) return out
  const [rows, tagRows] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        projectId: tasks.projectId,
        dueDate: tasks.dueDate,
        completedAt: tasks.completedAt,
        notes: tasks.notes,
      })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), inIds(tasks.id, ids))),
    db
      .select({ taskId: taskTags.taskId, name: tags.name })
      .from(taskTags)
      .innerJoin(tags, eq(tags.id, taskTags.tagId))
      .where(and(eq(taskTags.userId, userId), inIds(taskTags.taskId, ids)))
      .orderBy(asc(tags.name)),
  ])
  const projectIds = [...new Set(rows.flatMap((r) => (r.projectId ? [r.projectId] : [])))]
  const projectRows = projectIds.length
    ? await db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(eq(projects.userId, userId), inIds(projects.id, projectIds)))
    : []
  const projectName = new Map(projectRows.map((p) => [p.id, p.name] as const))
  const tagsOf = new Map<string, string[]>()
  for (const t of tagRows) tagsOf.set(t.taskId, [...(tagsOf.get(t.taskId) ?? []), t.name])
  for (const r of rows) {
    out.set(r.id, {
      title: r.title,
      status: r.status,
      projectId: r.projectId,
      projectName: r.projectId ? (projectName.get(r.projectId) ?? null) : null,
      dueDate: r.dueDate,
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      tags: tagsOf.get(r.id) ?? [],
      notes: r.notes || null,
    })
  }
  return out
}
