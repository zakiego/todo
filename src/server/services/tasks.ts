// Tasks service, the shared CRUD + query layer used by both server functions
// and MCP tools. Every function is scoped to a userId. Returns `Task` view
// objects (tags + subtask counts folded in, timestamps as epoch-ms).
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, like, lte, notInArray, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { subtasks, tags, taskDependencies, taskLinks, taskRelations, taskTags, tasks } from '@/db/schema'
import type { SubtaskRow, TaskLinkRow, TaskRow } from '@/db/schema'
import type { Priority, Reminder, Subtask, Task, TaskLink, TaskLinkPreview, TaskStatus } from '@/lib/types'
import { newId } from '@/lib/id'
import { isClosedStatus, NOTES_MAX, TASK_LIST_MAX, TASK_STATUSES, TITLE_MAX } from '@/lib/constants'
import { isRealDate, startOfWeek } from '@/lib/date'
import { compareTasks } from '@/lib/task-sort'
import { linkTitleFallback, normalizeUrl } from '@/lib/links'
import { normTagName, tagKey } from '@/lib/tags'
import { assertProject, projectExists, projectSubtreeIds } from './projects'
import { fetchLinkMetadata } from './link-metadata'
import { insertTagRows, resolveTagWrite, tagNameField } from './tags'
import { tombstoneStatement } from './tombstones'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/

// The regex lets 2026-02-31 through, and it would render as Mar 3.
const calendarDay = z.string().regex(ISO_DATE, 'Use YYYY-MM-DD').refine(isRealDate, 'No such day on the calendar')
const dueDateField = calendarDay
  .nullable()
  .describe('Due calendar day "YYYY-MM-DD", or null for no date. A date replaces any dueWeek.')
const dueTimeField = z
  .string()
  .regex(TIME_24H, 'Use 24h HH:MM')
  .nullable()
  .describe('Due time of day "HH:MM" (24h), or null. A task planned for a week (dueWeek) has no time.')
const dueWeekField = calendarDay
  .nullable()
  .describe(
    'Plan the task for a whole week when you know the week but not the day: any "YYYY-MM-DD" in that ' +
      'week, stored as its Monday (weeks run Monday to Sunday). Clears dueDate and dueTime. Null clears it. ' +
      'Never pass a made-up dueDate for this.',
  )
const priorityField = z
  .enum(['none', 'low', 'medium', 'high'])
  .describe('Priority: none | low | medium | high.')
const tagNamesField = z
  .array(tagNameField)
  .describe(
    'Tags by name. Each goes to a tag the task already carries, else the nearest scope that has it (the ' +
      "task's project, the projects above it, universal), else a new universal tag.",
  )
const tagIdsField = z.array(z.string()).describe('Tags by id (list_tags). Ids that are not your tags are ignored.')
const statusField = z
  .enum(TASK_STATUSES)
  .describe(
    'Lifecycle: open (actionable) | in_progress (what you are working on right now, still open) | ' +
      'done (finished) | cancelled (abandoned, never counted as done).',
  )
const cancelReasonField = z
  .string()
  .max(500)
  .nullable()
  .describe('Why it was cancelled. Only meaningful with status "cancelled"; cleared on any other status.')
// Required on create so callers place every task deliberately: a project id, or
// an explicit null for the Inbox (nothing lands there by omission).
export const projectIdField = z
  .string({
    error: (iss) =>
      iss.input === undefined
        ? 'Required: pass a project id (see list_projects) or null for the Inbox.'
        : undefined,
  })
  .nullable()
  .describe('Required: a project id (must exist, see list_projects), or null for the Inbox.')
// Optional on create: attach the new task as a sub-task of another task.
const parentIdField = z
  .string()
  .nullable()
  .optional()
  .describe(
    'Attach as a sub-task of this parent task id. Any task can be a parent, a sub-task included: sub-tasks ' +
      "nest to any depth. The child inherits the parent's project, so `projectId` is ignored. Omit or null for " +
      'a top-level task.',
  )
const remindersField = z
  .array(
    z.discriminatedUnion('type', [
      z.strictObject({
        type: z.literal('relative'),
        minutesBefore: z
          .number()
          .int()
          .min(0)
          .max(40_320)
          .describe('Minutes before the due date/time (max 4 weeks).'),
      }),
      z.strictObject({
        type: z.literal('absolute'),
        at: z
          .union([
            z.iso.datetime({ offset: true, local: true }),
            // Zod 4.5+ wants seconds once there's a Z or an offset. Keep taking "...T07:00+08:00", which
            // older writes may have stored, so a task that carries one still saves.
            z.iso.datetime({ offset: true, local: true, precision: -1 }),
          ])
          .describe('Absolute moment, ISO 8601 (offset allowed), e.g. "2026-07-03T07:00:00+08:00".'),
      }),
    ]),
  )
  .max(10)
  .describe('Reminders to persist on the task (replaces the set); delivery is a client concern.')

export const taskInput = z.strictObject({
  title: z.string().trim().min(1).max(TITLE_MAX).describe('What to do.'),
  notes: z.string().max(NOTES_MAX).optional().describe('Longer description / details.'),
  dueDate: dueDateField.optional(),
  dueTime: dueTimeField.optional(),
  dueWeek: dueWeekField.optional(),
  priority: priorityField.optional(),
  projectId: projectIdField,
  parentId: parentIdField,
  tags: tagNamesField.optional(),
  tagIds: tagIdsField.optional(),
  reminders: remindersField.optional(),
  subtasks: z
    .array(z.string().min(1).max(300))
    .max(50)
    .optional()
    .describe('Checklist items to create with the task, in order. Saves a follow-up add_subtask per item.'),
})

// Re-parenting is its own operation (not part of update_task) because it carries
// invariants the other fields don't: no cycles, and the task and its whole
// sub-tree following the parent's project.
export const setParentInput = z.strictObject({
  id: z.string().describe('The task to move. Its own sub-tasks, at any depth, come with it.'),
  parentId: z
    .string()
    .nullable()
    .describe(
      "New parent task id (any task outside this one's own sub-tree), or null to detach back to top-level.",
    ),
})

export const taskUpdateInput = z.strictObject({
  id: z.string(),
  title: z.string().trim().min(1).max(TITLE_MAX).optional(),
  notes: z.string().max(NOTES_MAX).optional(),
  dueDate: dueDateField.optional(),
  dueTime: dueTimeField.optional(),
  dueWeek: dueWeekField.optional(),
  priority: priorityField.optional(),
  projectId: z.string().nullable().optional(),
  completed: z
    .boolean()
    .optional()
    .describe('Shorthand for status: true = done, false = open. `status` wins if both are given.'),
  status: statusField.optional(),
  cancelReason: cancelReasonField.optional(),
  tags: tagNamesField
    .optional()
    .describe('Replace the whole tag set, by name (use addTags/removeTags to change it). Names resolve as on create.'),
  tagIds: tagIdsField.optional().describe('Replace the whole tag set, by id. With `tags` too, the set is both.'),
  addTags: tagNamesField.optional().describe('Tags to add by name, keeping the rest: no read-modify-write needed.'),
  removeTags: z
    .array(z.string())
    .optional()
    .describe('Tags to take off by name, keeping the rest. Never creates a tag.'),
  reminders: remindersField.optional(),
  blockedBy: z
    .array(z.string())
    .max(50)
    .optional()
    .describe(
      'Replace the set of tasks that must close before this one can start (task ids; [] clears it). ' +
        'Cycles are rejected.',
    ),
  related: z
    .array(z.string())
    .max(50)
    .optional()
    .describe(
      'Replace the set of related tasks (task ids; [] clears it). The link is two-way, so each of them lists ' +
        'this task too, and it carries no rules: nothing blocks, moves or completes.',
    ),
})

export const taskFilterInput = z.strictObject({
  projectId: z.string().nullable().optional().describe('Filter to a project (null = Inbox).'),
  includeSubprojects: z
    .boolean()
    .optional()
    .describe(
      "With a projectId: also match tasks in the project's sub-projects, at any depth (what its page in the app shows).",
    ),
  parentId: z
    .string()
    .nullable()
    .optional()
    .describe("Filter by parent: null = only top-level tasks, or a task id = only that task's direct sub-tasks."),
  completed: z
    .boolean()
    .optional()
    .describe(
      'Filter by closed-ness: false = open *and* in progress, true = done *and* cancelled. ' +
        'Use `status` to separate them.',
    ),
  status: z
    .union([statusField, z.array(statusField).min(1)])
    .optional()
    .describe('Filter by lifecycle status: one of open|in_progress|done|cancelled, or an array of them.'),
  dueDate: z.string().regex(ISO_DATE).optional().describe('Exactly this due date (dated tasks only).'),
  dueBefore: z.string().regex(ISO_DATE).optional().describe('Due strictly before (exclusive). Dated tasks only.'),
  dueAfter: z.string().regex(ISO_DATE).optional().describe('Due on/after (inclusive). Dated tasks only.'),
  dueWeek: z
    .string()
    .regex(ISO_DATE)
    .optional()
    .describe('Only tasks planned for this week as a whole (dueWeek): any "YYYY-MM-DD" in the week.'),
  tag: z.string().optional().describe('Only tasks carrying this tag (deprecated, prefer tags[]).'),
  tags: z
    .array(z.string().min(1))
    .optional()
    .describe(
      'Only tasks carrying these tags, by name (case-insensitive; a name matches its tag in any scope). ' +
        'Combine per tagMode.',
    ),
  tagIds: z.array(z.string()).optional().describe('Only tasks carrying these tags, by id. Combine per tagMode.'),
  tagMode: z
    .enum(['any', 'all'])
    .optional()
    .describe('How tags[] and tagIds[] combine: "any" = at least one (default), "all" = every one.'),
  search: z.string().optional().describe('Substring match on title, notes and tag names.'),
  priority: priorityField.optional().describe('Only tasks with this priority.'),
  noDueDate: z
    .boolean()
    .optional()
    .describe(
      'true = only unscheduled tasks, with no date and no week (the "someday" bucket); ' +
        'false = only ones with a date or a week.',
    ),
  hasOpenSubtasks: z
    .boolean()
    .optional()
    .describe('true = only tasks with at least one open subtask; false = only tasks without any.'),
  blocked: z
    .boolean()
    .optional()
    .describe('true = only tasks waiting on an open blocker; false = only tasks free to start.'),
  limit: z.number().int().positive().max(500).optional(),
})

export const subtaskInput = z.strictObject({
  taskId: z.string(),
  title: z.string().trim().min(1).max(TITLE_MAX),
})

export const subtaskRenameInput = z.strictObject({
  id: z.string(),
  title: subtaskInput.shape.title,
})

export const taskLinkInput = z.strictObject({
  taskId: z.string(),
  url: z
    .string()
    .min(1)
    .max(2048)
    .describe('The http(s) URL to attach (a bare "github.com/…" gets https:// prefixed).'),
})

export type TaskInput = z.infer<typeof taskInput>
export type TaskUpdateInput = z.infer<typeof taskUpdateInput>
export type SetParentInput = z.infer<typeof setParentInput>
export type TaskFilter = z.infer<typeof taskFilterInput>
export interface TaskDetail extends Task {
  subtasks: Subtask[]
  links: TaskLink[]
  /** Direct sub-tasks (child issues), each a full enriched task in agenda order. */
  children: Task[]
}

// `column IN (ids)` for an id list that grows with the user's data. D1 rejects a
// statement with more than 100 bound parameters ("too many SQL variables"), and
// inArray binds one per id, so the list goes in as a single JSON parameter.
export function inIds(column: AnySQLiteColumn, ids: string[]): SQL {
  return sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`
}

// The same cap splits a long multi-row insert (a 50-item checklist binds 350
// values) into several statements, `columns` being the values bound per row.
export function chunks<T>(rows: T[], columns: number): T[][] {
  const size = Math.floor(100 / columns)
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size))
  return out
}

function parseReminders(raw: string): Reminder[] {
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? (v as Reminder[]) : []
  } catch {
    return []
  }
}

function baseTask(row: TaskRow) {
  return {
    id: row.id,
    projectId: row.projectId,
    parentId: row.parentId,
    title: row.title,
    notes: row.notes,
    dueDate: row.dueDate,
    dueTime: row.dueTime,
    dueWeek: row.dueWeek,
    priority: row.priority as Priority,
    reminders: parseReminders(row.reminders),
    recurringId: row.recurringId,
    status: row.status as TaskStatus,
    completed: row.completed,
    completedAt: row.completedAt ? row.completedAt.getTime() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.getTime() : null,
    cancelReason: row.cancelReason,
    position: row.position,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  }
}

// Fold tags + subtask counts + link counts into a set of rows.
async function enrich(db: DB, rows: TaskRow[]): Promise<Task[]> {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  // The reads are independent, so they go out as one parallel wave.
  const [tagRows, subRows, childRows, linkRows, depRows, relRows] = await Promise.all([
    // In the order they were added. The join drops a link to a tag that's gone.
    db
      .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
      .from(taskTags)
      .innerJoin(tags, eq(tags.id, taskTags.tagId))
      .where(inIds(taskTags.taskId, ids))
      .orderBy(sql`${taskTags}.rowid`),
    db
      .select({
        taskId: subtasks.taskId,
        total: sql<number>`count(*)`,
        done: sql<number>`sum(case when ${subtasks.completed} then 1 else 0 end)`,
      })
      .from(subtasks)
      .where(inIds(subtasks.taskId, ids))
      .groupBy(subtasks.taskId),
    // Child-task (sub-task) counts: group the tasks table by parent_id over these
    // rows' ids. A row's own id appearing as some other row's parent_id is what
    // makes it a parent; a leaf gets 0/0.
    db
      .select({
        parentId: tasks.parentId,
        total: sql<number>`count(*)`,
        done: sql<number>`sum(case when ${tasks.completed} then 1 else 0 end)`,
      })
      .from(tasks)
      .where(inIds(tasks.parentId, ids))
      .groupBy(tasks.parentId),
    // Full link rows (slim projection) so a row can render its favicon preview,
    // not just a count. Ordered by position; bucketed per task below.
    db
      .select({
        id: taskLinks.id,
        taskId: taskLinks.taskId,
        url: taskLinks.url,
        title: taskLinks.title,
        faviconUrl: taskLinks.faviconUrl,
      })
      .from(taskLinks)
      .where(inIds(taskLinks.taskId, ids))
      .orderBy(asc(taskLinks.position)),
    // Dependency edges touching these rows, in both directions (a row can be the
    // blocked side, the blocker side, or both), each with its blocker's status.
    // The blockers often sit outside `rows`, so the join reaches them.
    db
      .select({
        taskId: taskDependencies.taskId,
        blockedById: taskDependencies.blockedById,
        blockerStatus: tasks.status,
      })
      .from(taskDependencies)
      .leftJoin(tasks, eq(tasks.id, taskDependencies.blockedById))
      .where(or(inIds(taskDependencies.taskId, ids), inIds(taskDependencies.blockedById, ids))),
    // Related pairs touching these rows, in the order they were made. A pair is
    // one row with either task in either column, so both columns are read and
    // each pair is listed on both of its tasks below.
    db
      .select({ taskId: taskRelations.taskId, relatedId: taskRelations.relatedId })
      .from(taskRelations)
      .where(or(inIds(taskRelations.taskId, ids), inIds(taskRelations.relatedId, ids)))
      .orderBy(sql`${taskRelations}.rowid`),
  ])

  const tagMap = new Map<string, string[]>()
  for (const t of tagRows) tagMap.set(t.taskId, [...(tagMap.get(t.taskId) ?? []), t.tagId])
  const subMap = new Map<string, { total: number; done: number }>()
  for (const s of subRows) subMap.set(s.taskId, { total: Number(s.total), done: Number(s.done) })
  const childMap = new Map<string, { total: number; done: number }>()
  for (const c of childRows) {
    if (c.parentId) childMap.set(c.parentId, { total: Number(c.total), done: Number(c.done) })
  }
  const linkMap = new Map<string, TaskLinkPreview[]>()
  for (const l of linkRows) {
    const arr = linkMap.get(l.taskId) ?? []
    arr.push({ id: l.id, url: l.url, title: l.title, faviconUrl: l.faviconUrl })
    linkMap.set(l.taskId, arr)
  }

  const blockedByMap = new Map<string, string[]>()
  const blocksMap = new Map<string, string[]>()
  // Only *unclosed* blockers actually block: a done or cancelled blocker is
  // settled, so whatever waited on it is free to start. One still in progress
  // isn't settled, so it keeps blocking.
  const openBlockers = new Set<string>()
  for (const d of depRows) {
    blockedByMap.set(d.taskId, [...(blockedByMap.get(d.taskId) ?? []), d.blockedById])
    blocksMap.set(d.blockedById, [...(blocksMap.get(d.blockedById) ?? []), d.taskId])
    if (d.blockerStatus != null && !isClosedStatus(d.blockerStatus as TaskStatus)) openBlockers.add(d.blockedById)
  }
  const relatedMap = new Map<string, string[]>()
  for (const r of relRows) {
    relatedMap.set(r.taskId, [...(relatedMap.get(r.taskId) ?? []), r.relatedId])
    relatedMap.set(r.relatedId, [...(relatedMap.get(r.relatedId) ?? []), r.taskId])
  }

  return rows.map((r) => {
    const counts = subMap.get(r.id) ?? { total: 0, done: 0 }
    const childCounts = childMap.get(r.id) ?? { total: 0, done: 0 }
    const links = linkMap.get(r.id) ?? []
    const blockedBy = blockedByMap.get(r.id) ?? []
    return {
      ...baseTask(r),
      tagIds: tagMap.get(r.id) ?? [],
      subtaskTotal: counts.total,
      subtaskDone: counts.done,
      childTotal: childCounts.total,
      childDone: childCounts.done,
      linkCount: links.length,
      links,
      blockedBy,
      blocks: blocksMap.get(r.id) ?? [],
      blocked: blockedBy.some((id) => openBlockers.has(id)),
      related: relatedMap.get(r.id) ?? [],
    }
  })
}

// The single place `status` and its mirrors are written together. `completed`
// answers "is it closed?" for every list/count/sort; the two timestamps record
// *how* it closed. Letting them drift is what makes completion stats lie, so
// every status write goes through here.
export function statusPatch(status: TaskStatus, reason?: string | null): Partial<TaskRow> {
  const now = new Date()
  return {
    status,
    completed: isClosedStatus(status),
    completedAt: status === 'done' ? now : null,
    cancelledAt: status === 'cancelled' ? now : null,
    cancelReason: status === 'cancelled' ? (reason ?? null) : null,
    updatedAt: now,
  }
}

type Schedule = Pick<TaskRow, 'dueDate' | 'dueTime' | 'dueWeek'>

// A task is planned for a day (dueDate, maybe with a dueTime) or for a whole
// week (dueWeek, that week's Monday), never both. From the fields a caller
// passed and the week the task is on now (null on create), work out what to
// write: a week clears the day and its time, a day clears the week, clearing
// the day clears its time unless one is given, and a time on a week-level task
// is refused.
function scheduleFields(
  given: Partial<Schedule>,
  currentWeek: string | null,
): Partial<Schedule> {
  if (given.dueDate && given.dueWeek) {
    throw new Error('Pass dueDate or dueWeek, not both: a task is planned for a day or for a week.')
  }
  const out: Partial<Schedule> = {}
  if (given.dueDate !== undefined) out.dueDate = given.dueDate
  if (given.dueTime !== undefined) out.dueTime = given.dueTime
  // Clearing the day takes its time too, unless the same write sets one. A
  // time with no day is still allowed: quick add makes one from "standup 9:30".
  else if (given.dueDate === null) out.dueTime = null
  if (given.dueDate) out.dueWeek = null
  if (given.dueWeek !== undefined) out.dueWeek = given.dueWeek && startOfWeek(given.dueWeek)
  const week = out.dueWeek !== undefined ? out.dueWeek : currentWeek
  if (week && given.dueTime) {
    throw new Error('A week has no time of day. Give the task a dueDate to set a dueTime.')
  }
  if (out.dueWeek) {
    out.dueDate = null
    out.dueTime = null
  }
  return out
}

// The statements that link a task to its tags, for the caller to batch.
function linkTags(db: DB, userId: string, taskId: string, tagIds: string[]): BatchItem<'sqlite'>[] {
  const rows = tagIds.map((tagId) => ({ taskId, userId, tagId }))
  return chunks(rows, 3).map((part) => db.insert(taskTags).values(part))
}

export async function listTasks(db: DB, userId: string, filter: TaskFilter = {}): Promise<Task[]> {
  const f = taskFilterInput.parse(filter)
  const conds = [eq(tasks.userId, userId)]
  if (f.completed !== undefined) conds.push(eq(tasks.completed, f.completed))
  if (f.status !== undefined) {
    const wanted = Array.isArray(f.status) ? f.status : [f.status]
    conds.push(wanted.length === 1 ? eq(tasks.status, wanted[0]!) : inArray(tasks.status, wanted))
  }
  if (f.projectId === null) conds.push(isNull(tasks.projectId))
  else if (f.projectId !== undefined) {
    conds.push(
      f.includeSubprojects
        ? inIds(tasks.projectId, await projectSubtreeIds(db, userId, f.projectId))
        : eq(tasks.projectId, f.projectId),
    )
  }
  if (f.parentId !== undefined) {
    conds.push(f.parentId === null ? isNull(tasks.parentId) : eq(tasks.parentId, f.parentId))
  }
  if (f.dueDate) conds.push(eq(tasks.dueDate, f.dueDate))
  if (f.dueBefore) conds.push(lte(tasks.dueDate, addExclusive(f.dueBefore)))
  if (f.dueAfter) conds.push(gte(tasks.dueDate, f.dueAfter))
  if (f.dueWeek) conds.push(eq(tasks.dueWeek, startOfWeek(f.dueWeek)))
  if (f.priority) conds.push(eq(tasks.priority, f.priority))
  if (f.noDueDate !== undefined) {
    // A week counts as a schedule too: "someday" means neither.
    const m = f.noDueDate
      ? and(isNull(tasks.dueDate), isNull(tasks.dueWeek))
      : or(isNotNull(tasks.dueDate), isNotNull(tasks.dueWeek))
    if (m) conds.push(m)
  }
  if (f.hasOpenSubtasks !== undefined) {
    const withOpen = db
      .select({ taskId: subtasks.taskId })
      .from(subtasks)
      .where(and(eq(subtasks.userId, userId), eq(subtasks.completed, false)))
    conds.push(f.hasOpenSubtasks ? inArray(tasks.id, withOpen) : notInArray(tasks.id, withOpen))
  }
  if (f.search) {
    const q = `%${f.search}%`
    // A tag's name matches without its "#", so "#inp" finds #input.
    const tagQ = normTagName(f.search)
    const m = or(
      like(tasks.title, q),
      like(tasks.notes, q),
      tagQ
        ? sql`exists (select 1 from ${taskTags} inner join ${tags} on ${tags.id} = ${taskTags.tagId}
            where ${taskTags.taskId} = ${tasks.id} and ${tags.name} like ${`%${tagQ}%`})`
        : undefined,
    )
    if (m) conds.push(m)
  }
  // A name matches its tag in any scope; an id matches just that tag. Both go
  // in as one JSON parameter each, so a long list stays under D1's cap.
  const wantedNames = [...(f.tags ?? []), ...(f.tag ? [f.tag] : [])]
  const wantedKeys = [...new Set(wantedNames.map((t) => tagKey(normTagName(t))).filter(Boolean))]
  const wantedIds = [...new Set(f.tagIds ?? [])]
  if (wantedKeys.length || wantedIds.length) {
    const nameIn = sql`lower(${tags.name}) in (select value from json_each(${JSON.stringify(wantedKeys)}))`
    const idIn = inIds(taskTags.tagId, wantedIds)
    const matched = db
      .select({ taskId: taskTags.taskId })
      .from(taskTags)
      .innerJoin(tags, eq(tags.id, taskTags.tagId))
      .where(and(eq(taskTags.userId, userId), or(nameIn, idIn)))
      .groupBy(taskTags.taskId)
    // "all" counts distinct names, not tags: #visit in two scopes is one name.
    const tagged =
      f.tagMode === 'all'
        ? await matched.having(
            and(
              sql`count(distinct case when ${nameIn} then lower(${tags.name}) end) = ${wantedKeys.length}`,
              sql`count(distinct case when ${idIn} then ${taskTags.tagId} end) = ${wantedIds.length}`,
            ),
          )
        : await matched
    const ids = tagged.map((t) => t.taskId)
    if (!ids.length) return []
    conds.push(inIds(tasks.id, ids))
  }

  const rows = await db.select().from(tasks).where(and(...conds)).orderBy(asc(tasks.position))
  let enriched = (await enrich(db, rows)).sort(compareTasks)
  // `blocked` is derived from the dependency graph, not a column; filter after
  // enrichment (and before `limit`, so the cap still returns a full page).
  if (f.blocked !== undefined) enriched = enriched.filter((t) => t.blocked === f.blocked)
  return f.limit ? enriched.slice(0, f.limit) : enriched
}

// "before X" is exclusive; on YYYY-MM-DD strings that's "<= day before X".
function addExclusive(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, (m ?? 1) - 1, (d ?? 1) - 1)
  const yy = dt.getFullYear()
  const mm = String(dt.getMonth() + 1).padStart(2, '0')
  const dd = String(dt.getDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export async function getTask(db: DB, userId: string, id: string): Promise<Task | null> {
  const [row] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
    .limit(1)
  if (!row) return null
  const [task] = await enrich(db, [row])
  return task
}

// Several tasks by id, enriched, in canonical agenda order. Used to write a
// bulk edit's result back into the client's collection without a refetch.
export async function getTasks(db: DB, userId: string, ids: string[]): Promise<Task[]> {
  if (!ids.length) return []
  const rows = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, userId), inIds(tasks.id, ids)))
  return (await enrich(db, rows)).sort(compareTasks)
}

export async function getTaskDetail(db: DB, userId: string, id: string): Promise<TaskDetail | null> {
  const [task, subtaskList, links, children] = await Promise.all([
    getTask(db, userId, id),
    listSubtasks(db, userId, id),
    listTaskLinks(db, userId, id),
    listChildren(db, userId, id),
  ])
  if (!task) return null
  return { ...task, subtasks: subtaskList, links, children }
}

// Every task under `id`, at any depth (not `id` itself), read breadth-first: one
// query per level. The `seen` guard ends the walk at a cycle, which only bad
// data can hold.
async function subtreeOf(db: DB, userId: string, id: string): Promise<{ id: string; completed: boolean }[]> {
  const seen = new Set<string>([id])
  const out: { id: string; completed: boolean }[] = []
  let frontier = [id]
  while (frontier.length) {
    const rows = await db
      .select({ id: tasks.id, completed: tasks.completed })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), inIds(tasks.parentId, frontier)))
    const next: string[] = []
    for (const r of rows) {
      if (!seen.has(r.id)) {
        seen.add(r.id)
        out.push(r)
        next.push(r.id)
      }
    }
    frontier = next
  }
  return out
}

// Direct sub-tasks of a task, enriched and in canonical agenda order.
export async function listChildren(db: DB, userId: string, parentId: string): Promise<Task[]> {
  const rows = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, userId), eq(tasks.parentId, parentId)))
    .orderBy(asc(tasks.position))
  return (await enrich(db, rows)).sort(compareTasks)
}

// Attach (`parentId` = any other task), re-parent, or detach (`parentId` = null)
// a task, along with everything under it. Sub-tasks nest to any depth, but never
// under their own sub-tree, which would close a cycle. The task and its whole
// sub-tree take the new parent's project. Returns the moved task, enriched.
export async function setParent(db: DB, userId: string, input: SetParentInput): Promise<Task> {
  const { id, parentId } = setParentInput.parse(input)
  const [task] = await db
    .select({ id: tasks.id, parentId: tasks.parentId })
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
    .limit(1)
  if (!task) throw new Error('Task not found')

  if (parentId === null) {
    if (task.parentId !== null) {
      await db
        .update(tasks)
        .set({ parentId: null, updatedAt: new Date() })
        .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
    }
  } else {
    if (parentId === id) throw new Error('A task cannot be its own sub-task.')
    const [parent, below] = await Promise.all([resolveParent(db, userId, parentId), subtreeOf(db, userId, id)])
    if (below.some((r) => r.id === parent.id)) {
      throw new Error('A task cannot be nested under one of its own sub-tasks.')
    }
    const now = new Date()
    const writes: BatchItem<'sqlite'>[] = [
      db
        .update(tasks)
        .set({ parentId: parent.id, projectId: parent.projectId, updatedAt: now })
        .where(and(eq(tasks.id, id), eq(tasks.userId, userId))),
    ]
    // The sub-tree comes along, into the parent's project too.
    if (below.length) {
      writes.push(
        db
          .update(tasks)
          .set({ projectId: parent.projectId, updatedAt: now })
          .where(and(eq(tasks.userId, userId), inIds(tasks.id, below.map((r) => r.id)))),
      )
    }
    await runBatch(db, writes)
  }
  const out = await getTask(db, userId, id)
  if (!out) throw new Error('Task not found')
  return out
}

// Load a task that is about to become a parent: it must exist and belong to the
// user. Any task can be one, a sub-task included. Returns the row so callers can
// inherit its project.
async function resolveParent(db: DB, userId: string, parentId: string): Promise<TaskRow> {
  const [parent] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, parentId), eq(tasks.userId, userId)))
    .limit(1)
  if (!parent) throw new Error(`Parent task not found: ${parentId}`)
  return parent
}

// A create sent again with the id it was made with (a retry after the
// response got lost) gets the task back as it is, so nothing in the input
// lands twice. The same id on someone else's task is refused. Null when the
// id is new.
async function retriedTask(db: DB, userId: string, id: string): Promise<Task | null> {
  const [row] = await db.select({ userId: tasks.userId }).from(tasks).where(eq(tasks.id, id)).limit(1)
  if (!row) return null
  if (row.userId !== userId) throw new Error(`Task id already in use: ${id}`)
  return getTask(db, userId, id)
}

// `opts.id` lets the caller (the web app's TanStack DB collection) supply the
// client-generated id so an optimistic row keeps a stable key through server
// confirmation; MCP callers omit it and get a fresh server id. Sent again with
// the same id, it answers with the task already made. `opts.recurringId`
// is internal, set by the recurring service when materializing an occurrence.
export async function createTask(
  db: DB,
  userId: string,
  input: TaskInput,
  opts: { id?: string; recurringId?: string } = {},
): Promise<Task> {
  const data = taskInput.parse(input)
  if (opts.id) {
    const again = await retriedTask(db, userId, opts.id)
    if (again) return again
  }
  const schedule = scheduleFields(data, null)
  // A child inherits (and locks to) its parent's project; otherwise validate the
  // requested project id.
  let projectId = data.projectId
  let parentId: string | null = null
  if (typeof data.parentId === 'string') {
    const parent = await resolveParent(db, userId, data.parentId)
    parentId = parent.id
    projectId = parent.projectId
  } else if (typeof data.projectId === 'string') {
    await assertProject(db, userId, data.projectId)
  }
  const tagWrite = await resolveTagWrite(db, userId, {
    ids: data.tagIds,
    names: data.tags,
    current: [],
    projectId,
  })
  const now = new Date()
  const row: TaskRow = {
    id: opts.id ?? newId('task'),
    userId,
    projectId,
    parentId,
    title: data.title,
    notes: data.notes ?? '',
    dueDate: schedule.dueDate ?? null,
    dueTime: schedule.dueTime ?? null,
    dueWeek: schedule.dueWeek ?? null,
    priority: data.priority ?? 'none',
    reminders: JSON.stringify(data.reminders ?? []),
    status: 'open',
    completed: false,
    completedAt: null,
    cancelledAt: null,
    cancelReason: null,
    position: Date.now(),
    recurringId: opts.recurringId ?? null,
    createdAt: now,
    updatedAt: now,
  }
  // The row, any tags its names made, its tag links and its checklist go out as
  // one batch, task row first.
  const writes: BatchItem<'sqlite'>[] = [db.insert(tasks).values(row)]
  const tagIds = tagWrite?.ids ?? []
  if (tagWrite) writes.push(...insertTagRows(db, tagWrite.created), ...linkTags(db, userId, row.id, tagIds))
  // Inline checklist items, created in the order given (position keeps it).
  const checklist = (data.subtasks ?? []).map((t) => t.trim()).filter(Boolean)
  const base = Date.now()
  const items = checklist.map((title, i) => ({
    id: newId('sub'),
    taskId: row.id,
    userId,
    title,
    completed: false,
    position: base + i,
    createdAt: now,
  }))
  for (const part of chunks(items, 7)) writes.push(db.insert(subtasks).values(part))
  try {
    await runBatch(db, writes)
  } catch (e) {
    // Two sends of one create can overlap, the first still running when its
    // retry lands. The batch is all or nothing, so the send that lost finds
    // the winner's task and answers with it.
    const again = opts.id ? await getTask(db, userId, opts.id) : null
    if (again) return again
    throw e
  }
  return {
    ...baseTask(row),
    tagIds,
    subtaskTotal: checklist.length,
    subtaskDone: 0,
    childTotal: 0,
    childDone: 0,
    linkCount: 0,
    links: [],
    blockedBy: [],
    blocks: [],
    blocked: false,
    related: [],
  }
}

export async function updateTask(db: DB, userId: string, input: TaskUpdateInput): Promise<Task> {
  const { id, tags: tagNames, tagIds, addTags, removeTags, blockedBy, related, ...rest } = taskUpdateInput.parse(input)
  const touchesTags = tagNames !== undefined || tagIds !== undefined || !!(addTags?.length || removeTags?.length)
  // The related set asked for. A task can't be related to itself, so its own id
  // just drops out.
  const wantedRelated = related && [...new Set(related)].filter((r) => r !== id)
  // Everything the write depends on, read in one parallel wave.
  const [[existing], projectFound, currentTags, currentBlockers, below, currentRelated, found] = await Promise.all([
    db
      .select({ id: tasks.id, parentId: tasks.parentId, projectId: tasks.projectId, dueWeek: tasks.dueWeek })
      .from(tasks)
      .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
      .limit(1),
    typeof rest.projectId === 'string' ? projectExists(db, userId, rest.projectId) : true,
    touchesTags
      ? db
          .select({ tagId: taskTags.tagId })
          .from(taskTags)
          .where(and(eq(taskTags.userId, userId), eq(taskTags.taskId, id)))
          .orderBy(sql`${taskTags}.rowid`)
      : [],
    blockedBy !== undefined
      ? db
          .select({ id: taskDependencies.blockedById })
          .from(taskDependencies)
          .where(and(eq(taskDependencies.userId, userId), eq(taskDependencies.taskId, id)))
      : [],
    // The sub-tree a project move carries along.
    rest.projectId !== undefined ? subtreeOf(db, userId, id) : [],
    wantedRelated ? relatedIdsOf(db, userId, id) : [],
    // Which of the wanted related ids are the user's tasks.
    wantedRelated?.length
      ? db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.userId, userId), inIds(tasks.id, wantedRelated)))
      : [],
  ])
  if (!existing) throw new Error('Task not found')
  // A sub-task's project follows its top-level task's; block changing it
  // directly (moving the top-level task, or detaching first, is the supported
  // path). Re-setting the same value is a harmless no-op and allowed.
  if (existing.parentId && rest.projectId !== undefined && rest.projectId !== existing.projectId) {
    throw new Error("A sub-task's project follows its top-level task. Detach it, or move the top-level task instead.")
  }
  if (!projectFound) throw new Error(`Project not found: ${rest.projectId}`)
  const unknown = wantedRelated?.find((r) => !found.some((t) => t.id === r))
  if (unknown) throw new Error(`Related task not found: ${unknown}`)
  // Checked before anything is written, and written in the same batch as the
  // row, so a refused blocker leaves the whole update undone.
  const dependencyChanges =
    blockedBy !== undefined
      ? await dependencyWrites(db, userId, id, blockedBy, currentBlockers.map((r) => r.id))
      : []
  const patch: Partial<TaskRow> = { updatedAt: new Date(), ...scheduleFields(rest, existing.dueWeek) }
  if (rest.title !== undefined) patch.title = rest.title
  if (rest.notes !== undefined) patch.notes = rest.notes
  if (rest.priority !== undefined) patch.priority = rest.priority
  if (rest.projectId !== undefined) patch.projectId = rest.projectId
  if (rest.reminders !== undefined) patch.reminders = JSON.stringify(rest.reminders)
  // `status` is the explicit form; `completed` the legacy shorthand. Given both,
  // status wins. A bare cancelReason edits the note on an already-cancelled task.
  const nextStatus: TaskStatus | undefined =
    rest.status ?? (rest.completed !== undefined ? (rest.completed ? 'done' : 'open') : undefined)
  if (nextStatus) {
    Object.assign(patch, statusPatch(nextStatus, rest.cancelReason))
  } else if (rest.cancelReason !== undefined) {
    patch.cancelReason = rest.cancelReason
  }
  const writes: BatchItem<'sqlite'>[] = [
    db.update(tasks).set(patch).where(and(eq(tasks.id, id), eq(tasks.userId, userId))),
  ]
  // Moving a top-level task to another project carries its whole sub-tree along
  // (a sub-task's project is locked to its top-level task's).
  if (rest.projectId !== undefined && !existing.parentId && below.length) {
    writes.push(
      db
        .update(tasks)
        .set({ projectId: rest.projectId, updatedAt: new Date() })
        .where(and(eq(tasks.userId, userId), inIds(tasks.id, below.map((r) => r.id)))),
    )
  }
  // A whole new set (ids or names) wins over addTags/removeTags. Names resolve
  // against the project the task ends up in.
  const tagWrite = touchesTags
    ? await resolveTagWrite(db, userId, {
        ids: tagIds,
        names: tagNames,
        add: addTags,
        remove: removeTags,
        current: currentTags.map((r) => r.tagId),
        projectId: rest.projectId !== undefined && !existing.parentId ? rest.projectId : existing.projectId,
      })
    : null
  if (tagWrite) {
    writes.push(
      ...insertTagRows(db, tagWrite.created),
      db.delete(taskTags).where(and(eq(taskTags.userId, userId), eq(taskTags.taskId, id))),
      ...linkTags(db, userId, id, tagWrite.ids),
    )
  }
  // In the same batch as the row, so a failed update leaves the links as they were.
  if (wantedRelated) writes.push(...relinkRelated(db, userId, id, wantedRelated, currentRelated))
  writes.push(...dependencyChanges)
  await runBatch(db, writes)
  const task = await getTask(db, userId, id)
  if (!task) throw new Error('Task not found')
  return task
}

// Move a task through its lifecycle. `reason` is only kept for 'cancelled'.
export async function setStatus(
  db: DB,
  userId: string,
  id: string,
  status: TaskStatus,
  reason?: string | null,
): Promise<Task> {
  await db
    .update(tasks)
    .set(statusPatch(status, reason))
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
  const task = await getTask(db, userId, id)
  if (!task) throw new Error('Task not found')
  return task
}

// Focusing on a task starts it, as the row menus' Start does: the statement
// for the caller's batch. Guarded on the status, so a task that's already in
// progress, done or cancelled stays as it is.
export function startTaskIfOpen(db: DB, userId: string, id: string): BatchItem<'sqlite'> {
  return db
    .update(tasks)
    .set(statusPatch('in_progress'))
    .where(and(eq(tasks.id, id), eq(tasks.userId, userId), eq(tasks.status, 'open')))
}

// Checkbox shorthand: done ⇄ open. Cancelling goes through setStatus.
export async function setCompleted(
  db: DB,
  userId: string,
  id: string,
  completed: boolean,
): Promise<Task> {
  return setStatus(db, userId, id, completed ? 'done' : 'open')
}

// Delete a task and its checklist subtasks/tags/links. Its child tasks are, by
// default, orphaned back to top-level (no data loss), each keeping its own
// sub-tasks; pass `deleteChildren` to cascade-delete the whole sub-tree instead.
export async function deleteTask(
  db: DB,
  userId: string,
  id: string,
  opts: { deleteChildren?: boolean } = {},
): Promise<{ id: string; deletedChildren?: number }> {
  const ids = await deleteTaskTree(db, userId, id, !!opts.deleteChildren)
  return opts.deleteChildren ? { id, deletedChildren: ids.length - 1 } : { id }
}

// deleteTask's work, returning every id it deleted (the task's own first), so a
// bulk delete knows what a cascade already took without walking it again.
async function deleteTaskTree(db: DB, userId: string, id: string, deleteChildren: boolean): Promise<string[]> {
  // A cascade needs the sub-tree's ids up front; orphaning the children is a
  // single update.
  const ids = [id, ...(deleteChildren ? (await subtreeOf(db, userId, id)).map((r) => r.id) : [])]
  const writes: BatchItem<'sqlite'>[] = []
  if (!deleteChildren) {
    writes.push(
      db
        .update(tasks)
        .set({ parentId: null, updatedAt: new Date() })
        .where(and(eq(tasks.userId, userId), eq(tasks.parentId, id))),
    )
  }
  // Each statement covers the task and its whole sub-tree at once, so the batch
  // stays the same size whatever the sub-tree's size. Dependency edges go in
  // both directions: a deleted task must not keep anything blocked forever. So
  // do related links, from whichever column the task sits in.
  writes.push(
    db.delete(taskTags).where(and(eq(taskTags.userId, userId), inIds(taskTags.taskId, ids))),
    db.delete(subtasks).where(and(eq(subtasks.userId, userId), inIds(subtasks.taskId, ids))),
    db.delete(taskLinks).where(and(eq(taskLinks.userId, userId), inIds(taskLinks.taskId, ids))),
    db
      .delete(taskDependencies)
      .where(
        and(
          eq(taskDependencies.userId, userId),
          or(inIds(taskDependencies.taskId, ids), inIds(taskDependencies.blockedById, ids)),
        ),
      ),
    db
      .delete(taskRelations)
      .where(
        and(
          eq(taskRelations.userId, userId),
          or(inIds(taskRelations.taskId, ids), inIds(taskRelations.relatedId, ids)),
        ),
      ),
    tombstoneStatement(db, userId, 'task', ids),
    db.delete(tasks).where(and(eq(tasks.userId, userId), inIds(tasks.id, ids))),
  )
  await runBatch(db, writes)
  return ids
}

// ---- Dependencies ("blocked by") ----

export const dependencyInput = z.strictObject({
  taskId: z.string().describe('The blocked task, the one that has to wait.'),
  blockedById: z.string().describe('The blocker: it must close before the blocked task can start.'),
})

export type DependencyInput = z.infer<typeof dependencyInput>

const DEPENDENCY_CYCLE = 'That would create a dependency cycle: the blocker already waits on this task.'

// Walk the blocker graph up from `start` and report whether `target` is reachable.
// Used before inserting an edge: if the would-be blocker already waits (directly
// or transitively) on the task it would block, the chain is a deadlock.
async function dependsOn(db: DB, userId: string, start: string, target: string): Promise<boolean> {
  const seen = new Set<string>([start])
  let frontier = [start]
  while (frontier.length) {
    const rows = await db
      .select({ blockedById: taskDependencies.blockedById })
      .from(taskDependencies)
      .where(and(eq(taskDependencies.userId, userId), inIds(taskDependencies.taskId, frontier)))
    const next: string[] = []
    for (const r of rows) {
      if (r.blockedById === target) return true
      if (!seen.has(r.blockedById)) {
        seen.add(r.blockedById)
        next.push(r.blockedById)
      }
    }
    frontier = next
  }
  return false
}

// Record that `taskId` is blocked by `blockedById`. Idempotent; rejects
// self-links and any edge that would close a cycle.
async function linkDependency(db: DB, userId: string, taskId: string, blockedById: string): Promise<void> {
  if (taskId === blockedById) throw new Error('A task cannot block itself.')
  const [found, [existing]] = await Promise.all([
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), inArray(tasks.id, [taskId, blockedById]))),
    db
      .select({ taskId: taskDependencies.taskId })
      .from(taskDependencies)
      .where(
        and(
          eq(taskDependencies.userId, userId),
          eq(taskDependencies.taskId, taskId),
          eq(taskDependencies.blockedById, blockedById),
        ),
      )
      .limit(1),
  ])
  if (!found.some((r) => r.id === taskId)) throw new Error(`Task not found: ${taskId}`)
  if (!found.some((r) => r.id === blockedById)) throw new Error(`Blocking task not found: ${blockedById}`)
  if (existing) return
  if (await dependsOn(db, userId, blockedById, taskId)) {
    throw new Error(DEPENDENCY_CYCLE)
  }
  await db.insert(taskDependencies).values({ taskId, blockedById, userId, createdAt: new Date() })
}

// Record a dependency (see linkDependency). Returns the blocked task.
export async function addDependency(db: DB, userId: string, input: DependencyInput): Promise<Task> {
  const { taskId, blockedById } = dependencyInput.parse(input)
  await linkDependency(db, userId, taskId, blockedById)
  const task = await getTask(db, userId, taskId)
  if (!task) throw new Error('Task not found')
  return task
}

// Drop the edge (a no-op when it isn't there). Returns the unblocked task.
export async function removeDependency(db: DB, userId: string, input: DependencyInput): Promise<Task> {
  const { taskId, blockedById } = dependencyInput.parse(input)
  await db
    .delete(taskDependencies)
    .where(
      and(
        eq(taskDependencies.userId, userId),
        eq(taskDependencies.taskId, taskId),
        eq(taskDependencies.blockedById, blockedById),
      ),
    )
  const task = await getTask(db, userId, taskId)
  if (!task) throw new Error('Task not found')
  return task
}

// The statements that turn a task's blocker set from `current` into
// `blockedBy` (the `blockedBy` field on update_task), for the caller's batch.
// Every check runs before anything is written, so a refused blocker leaves the
// whole update undone. Each new edge starts at `taskId`, and a cycle check
// stops when it reaches `taskId`, so every new blocker can be checked against
// the graph as it is now. Only the difference is written: one delete for the
// edges that go, and the new ones in inserts of 25 rows (4 values each).
async function dependencyWrites(
  db: DB,
  userId: string,
  taskId: string,
  blockedBy: string[],
  current: string[],
): Promise<BatchItem<'sqlite'>[]> {
  const wanted = [...new Set(blockedBy)].filter((id) => id !== taskId)
  const removed = current.filter((id) => !wanted.includes(id))
  const added = wanted.filter((id) => !current.includes(id))
  if (added.length) {
    const found = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), inIds(tasks.id, added)))
    const missing = added.find((id) => !found.some((r) => r.id === id))
    if (missing) throw new Error(`Blocking task not found: ${missing}`)
    const cycles = await Promise.all(added.map((id) => dependsOn(db, userId, id, taskId)))
    if (cycles.some(Boolean)) throw new Error(DEPENDENCY_CYCLE)
  }
  const writes: BatchItem<'sqlite'>[] = []
  if (removed.length) {
    writes.push(
      db
        .delete(taskDependencies)
        .where(
          and(
            eq(taskDependencies.userId, userId),
            eq(taskDependencies.taskId, taskId),
            inIds(taskDependencies.blockedById, removed),
          ),
        ),
    )
  }
  const now = new Date()
  const rows = added.map((blockedById) => ({ taskId, blockedById, userId, createdAt: now }))
  for (const part of chunks(rows, 4)) writes.push(db.insert(taskDependencies).values(part).onConflictDoNothing())
  return writes
}

// ---- Related tasks ----
// Two tasks that belong together, and nothing more: no blocking, no nesting,
// nothing moves or completes with the other. Unlike "blocked by" it's two-way,
// so neither end is special.

export const relationInput = z.strictObject({
  taskId: z.string().describe('One of the two tasks.'),
  relatedId: z.string().describe('The other one. The link is two-way, so which is which makes no difference.'),
})

export type RelationInput = z.infer<typeof relationInput>

// A pair is one row whichever end it was made from, the smaller id in task_id,
// so the unique index on the pair covers both directions.
function pairOf(a: string, b: string): { taskId: string; relatedId: string } {
  return a < b ? { taskId: a, relatedId: b } : { taskId: b, relatedId: a }
}

// Relate two of the user's tasks, in any projects, closed ones included.
// Idempotent from either end; a self-link is rejected. Returns both tasks.
export async function addRelation(db: DB, userId: string, input: RelationInput): Promise<Task[]> {
  const { taskId, relatedId } = relationInput.parse(input)
  if (taskId === relatedId) throw new Error('A task cannot be related to itself.')
  const found = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), inArray(tasks.id, [taskId, relatedId])))
  if (!found.some((r) => r.id === taskId)) throw new Error(`Task not found: ${taskId}`)
  if (!found.some((r) => r.id === relatedId)) throw new Error(`Related task not found: ${relatedId}`)
  await db
    .insert(taskRelations)
    .values({ ...pairOf(taskId, relatedId), userId, createdAt: new Date() })
    .onConflictDoNothing()
  return getTasks(db, userId, [taskId, relatedId])
}

// Drop the link, from either end (a no-op when it isn't there). Returns both
// tasks.
export async function removeRelation(db: DB, userId: string, input: RelationInput): Promise<Task[]> {
  const { taskId, relatedId } = relationInput.parse(input)
  const pair = pairOf(taskId, relatedId)
  await db
    .delete(taskRelations)
    .where(
      and(
        eq(taskRelations.userId, userId),
        eq(taskRelations.taskId, pair.taskId),
        eq(taskRelations.relatedId, pair.relatedId),
      ),
    )
  return getTasks(db, userId, [taskId, relatedId])
}

// The ids a task is related to, from whichever column it sits in.
async function relatedIdsOf(db: DB, userId: string, id: string): Promise<string[]> {
  const rows = await db
    .select({ taskId: taskRelations.taskId, relatedId: taskRelations.relatedId })
    .from(taskRelations)
    .where(and(eq(taskRelations.userId, userId), or(eq(taskRelations.taskId, id), eq(taskRelations.relatedId, id))))
  return rows.map((r) => (r.taskId === id ? r.relatedId : r.taskId))
}

// The statements that turn a task's related set from `current` into `wanted`
// (the `related` field on update_task), for the caller's batch. Only the
// difference is written: one delete for the links that go, and the new ones in
// inserts of 25 rows (4 values each, under D1's cap). Links on both lists are
// left alone.
function relinkRelated(
  db: DB,
  userId: string,
  id: string,
  wanted: string[],
  current: string[],
): BatchItem<'sqlite'>[] {
  const removed = current.filter((r) => !wanted.includes(r))
  const added = wanted.filter((r) => !current.includes(r))
  const writes: BatchItem<'sqlite'>[] = []
  if (removed.length) {
    writes.push(
      db
        .delete(taskRelations)
        .where(
          and(
            eq(taskRelations.userId, userId),
            or(
              and(eq(taskRelations.taskId, id), inIds(taskRelations.relatedId, removed)),
              and(eq(taskRelations.relatedId, id), inIds(taskRelations.taskId, removed)),
            ),
          ),
        ),
    )
  }
  const now = new Date()
  const rows = added.map((r) => ({ ...pairOf(id, r), userId, createdAt: now }))
  for (const part of chunks(rows, 4)) writes.push(db.insert(taskRelations).values(part).onConflictDoNothing())
  return writes
}

// ---- Bulk operations ----
// Each item is processed independently: a bad row, schema-invalid ones
// included, is reported by index and skipped; the rest still land. The
// envelopes therefore accept rows as `unknown` and validate them one-by-one
// inside the loop (the strict per-row schema is still what tools advertise).
export interface BulkError {
  index: number
  error: string
}

function errText(e: unknown): string {
  if (e instanceof z.ZodError) {
    return e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
  }
  return e instanceof Error ? e.message : String(e)
}

export const bulkCreateInput = z.strictObject({
  tasks: z.array(taskInput).min(1).max(100).describe('Tasks to create (each like create_task).'),
})

const bulkCreateEnvelope = z.strictObject({ tasks: z.array(z.unknown()).min(1).max(100) })

export async function bulkCreateTasks(
  db: DB,
  userId: string,
  input: unknown,
): Promise<{ created: Array<{ index: number; id: string; title: string }>; errors: BulkError[] }> {
  const { tasks: items } = bulkCreateEnvelope.parse(input)
  const created: Array<{ index: number; id: string; title: string }> = []
  const errors: BulkError[] = []
  for (const [index, item] of items.entries()) {
    try {
      const t = await createTask(db, userId, taskInput.parse(item))
      created.push({ index, id: t.id, title: t.title })
    } catch (e) {
      errors.push({ index, error: errText(e) })
    }
  }
  return { created, errors }
}

export const bulkUpdateInput = z.strictObject({
  tasks: z.array(taskUpdateInput).min(1).max(100).describe('Patches to apply (each like update_task).'),
})

const bulkUpdateEnvelope = z.strictObject({ tasks: z.array(z.unknown()).min(1).max(100) })

export async function bulkUpdateTasks(
  db: DB,
  userId: string,
  input: unknown,
): Promise<{ updated: Array<{ index: number; id: string }>; errors: BulkError[] }> {
  const { tasks: items } = bulkUpdateEnvelope.parse(input)
  const updated: Array<{ index: number; id: string }> = []
  const errors: BulkError[] = []
  for (const [index, item] of items.entries()) {
    try {
      const t = await updateTask(db, userId, taskUpdateInput.parse(item))
      updated.push({ index, id: t.id })
    } catch (e) {
      errors.push({ index, error: errText(e) })
    }
  }
  return { updated, errors }
}

export const bulkCompleteInput = z.strictObject({
  ids: z.array(z.string()).min(1).max(100).describe('Task ids to close (or reopen).'),
  completed: z.boolean().optional().default(true).describe('false to reopen instead.'),
  status: statusField
    .optional()
    .describe('Explicit target status: "cancelled" closes the batch as abandoned. Wins over `completed`.'),
  reason: z.string().max(500).optional().describe('Shared cancel reason, applied to every id (status "cancelled").'),
})

export async function bulkCompleteTasks(
  db: DB,
  userId: string,
  input: z.input<typeof bulkCompleteInput>,
): Promise<{ completed: Array<{ index: number; id: string }>; errors: BulkError[]; status: TaskStatus }> {
  const { ids, completed, status, reason } = bulkCompleteInput.parse(input)
  const target: TaskStatus = status ?? (completed ? 'done' : 'open')
  const done: Array<{ index: number; id: string }> = []
  const errors: BulkError[] = []
  for (const [index, id] of ids.entries()) {
    try {
      await setStatus(db, userId, id, target, reason)
      done.push({ index, id })
    } catch (e) {
      errors.push({ index, error: errText(e) })
    }
  }
  return { completed: done, errors, status: target }
}

export const bulkDeleteInput = z.strictObject({
  ids: z.array(z.string()).min(1).max(100).describe('Task ids to delete permanently.'),
  deleteChildren: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Cascade-delete each task's whole sub-tree too, at any depth. Default false: its direct sub-tasks go back " +
        'to top-level, each keeping its own sub-tasks.',
    ),
})

export async function bulkDeleteTasks(
  db: DB,
  userId: string,
  input: z.input<typeof bulkDeleteInput>,
): Promise<{
  deleted: Array<{ index: number; id: string }>
  deletedChildren: number
  errors: BulkError[]
}> {
  const { ids, deleteChildren } = bulkDeleteInput.parse(input)
  const deleted: Array<{ index: number; id: string }> = []
  const errors: BulkError[] = []
  // A cascade can remove an id that appears later in the list; those aren't
  // failures: they're already gone, so count them and don't report them missing.
  const gone = new Set<string>()
  let deletedChildren = 0
  for (const [index, id] of ids.entries()) {
    try {
      if (!gone.has(id)) {
        const [row] = await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.id, id), eq(tasks.userId, userId)))
          .limit(1)
        if (!row) throw new Error('Task not found')
        const ids = await deleteTaskTree(db, userId, id, deleteChildren)
        for (const d of ids) gone.add(d)
        deletedChildren += ids.length - 1
      }
      deleted.push({ index, id })
    } catch (e) {
      errors.push({ index, error: errText(e) })
    }
  }
  return { deleted, deletedChildren, errors }
}

export const bulkMoveInput = z.strictObject({
  ids: z.array(z.string()).min(1).max(100).describe('Task ids to move.'),
  projectId: z.string().nullable().describe('Destination project id, or null for the Inbox.'),
})

export async function bulkMoveTasks(
  db: DB,
  userId: string,
  input: z.infer<typeof bulkMoveInput>,
): Promise<{ moved: Array<{ index: number; id: string }>; errors: BulkError[] }> {
  const { ids, projectId } = bulkMoveInput.parse(input)
  if (projectId !== null) await assertProject(db, userId, projectId)
  const moved: Array<{ index: number; id: string }> = []
  const errors: BulkError[] = []
  for (const [index, id] of ids.entries()) {
    try {
      await updateTask(db, userId, { id, projectId })
      moved.push({ index, id })
    } catch (e) {
      errors.push({ index, error: errText(e) })
    }
  }
  return { moved, errors }
}

// Every position in one statement, so the order lands whole or not at all.
// The ids go in as one JSON parameter, so a long list stays under D1's cap,
// and each task takes its index in the list (the last one, for an id listed
// twice). Ids that aren't the user's tasks are skipped. Position isn't in the
// changes feed, so updated_at stays as it is.
export async function reorderTasks(
  db: DB,
  userId: string,
  orderedIds: string[],
): Promise<{ ok: true }> {
  if (!orderedIds.length) return { ok: true }
  const ids = JSON.stringify(orderedIds)
  await db
    .update(tasks)
    .set({ position: sql`${Date.now()} + (select max(j.key) from json_each(${ids}) j where j.value = ${tasks.id})` })
    .where(and(eq(tasks.userId, userId), inIds(tasks.id, orderedIds)))
  return { ok: true }
}

// ---- Subtasks ----
function toSubtask(row: SubtaskRow): Subtask {
  return { id: row.id, title: row.title, completed: row.completed, position: row.position }
}

export async function listSubtasks(db: DB, userId: string, taskId: string): Promise<Subtask[]> {
  const rows = await db
    .select()
    .from(subtasks)
    .where(and(eq(subtasks.userId, userId), eq(subtasks.taskId, taskId)))
    .orderBy(asc(subtasks.position))
  return rows.map(toSubtask)
}

export async function addSubtask(
  db: DB,
  userId: string,
  input: z.infer<typeof subtaskInput>,
): Promise<Subtask> {
  const data = subtaskInput.parse(input)
  const [[task], [held]] = await Promise.all([
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.id, data.taskId), eq(tasks.userId, userId)))
      .limit(1),
    db
      .select({ n: count() })
      .from(subtasks)
      .where(and(eq(subtasks.userId, userId), eq(subtasks.taskId, data.taskId))),
  ])
  if (!task) throw new Error('Task not found')
  if ((held?.n ?? 0) >= TASK_LIST_MAX) throw new Error(`A task can hold up to ${TASK_LIST_MAX} checklist items`)
  const row: SubtaskRow = {
    id: newId('sub'),
    taskId: data.taskId,
    userId,
    title: data.title,
    completed: false,
    position: Date.now(),
    createdAt: new Date(),
  }
  await db.insert(subtasks).values(row)
  return toSubtask(row)
}

// Complete every open subtask of a task (the `completeSubtasks` cascade on
// complete_task). Returns how many were flipped.
export async function completeOpenSubtasks(db: DB, userId: string, taskId: string): Promise<number> {
  const open = and(
    eq(subtasks.taskId, taskId),
    eq(subtasks.userId, userId),
    eq(subtasks.completed, false),
  )
  const rows = await db.select({ id: subtasks.id }).from(subtasks).where(open)
  if (rows.length) await db.update(subtasks).set({ completed: true }).where(open)
  return rows.length
}

// Complete every open task under a parent, at any depth (the `completeChildren`
// cascade on complete_task). Returns how many were flipped.
export async function completeOpenChildren(db: DB, userId: string, parentId: string): Promise<number> {
  const open = (await subtreeOf(db, userId, parentId)).filter((r) => !r.completed).map((r) => r.id)
  if (open.length) {
    await db
      .update(tasks)
      .set(statusPatch('done'))
      .where(and(eq(tasks.userId, userId), inIds(tasks.id, open)))
  }
  return open.length
}

// How many tasks under a parent, at any depth, are still open. complete_task
// warns with it, so an open grandchild under a finished child still counts.
export async function countOpenDescendants(db: DB, userId: string, parentId: string): Promise<number> {
  return (await subtreeOf(db, userId, parentId)).filter((r) => !r.completed).length
}

export async function setSubtaskCompleted(
  db: DB,
  userId: string,
  id: string,
  completed: boolean,
): Promise<{ id: string; completed: boolean }> {
  await db
    .update(subtasks)
    .set({ completed })
    .where(and(eq(subtasks.id, id), eq(subtasks.userId, userId)))
  return { id, completed }
}

export async function renameSubtask(
  db: DB,
  userId: string,
  input: z.infer<typeof subtaskRenameInput>,
): Promise<{ id: string; title: string }> {
  const { id, title } = subtaskRenameInput.parse(input)
  await db
    .update(subtasks)
    .set({ title })
    .where(and(eq(subtasks.id, id), eq(subtasks.userId, userId)))
  return { id, title }
}

export async function deleteSubtask(db: DB, userId: string, id: string): Promise<{ id: string }> {
  await db.delete(subtasks).where(and(eq(subtasks.id, id), eq(subtasks.userId, userId)))
  return { id }
}

// ---- Links ----
function toTaskLink(row: TaskLinkRow): TaskLink {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    description: row.description,
    siteName: row.siteName,
    imageUrl: row.imageUrl,
    faviconUrl: row.faviconUrl,
    position: row.position,
    createdAt: row.createdAt.getTime(),
  }
}

export async function listTaskLinks(db: DB, userId: string, taskId: string): Promise<TaskLink[]> {
  const rows = await db
    .select()
    .from(taskLinks)
    .where(and(eq(taskLinks.userId, userId), eq(taskLinks.taskId, taskId)))
    .orderBy(asc(taskLinks.position))
  return rows.map(toTaskLink)
}

// Attach a URL to a task. The page's Open Graph metadata (title, favicon,
// description, image) is resolved server-side at attach time; unreachable or
// private pages fall back to a URL-derived title ("org/repo#123" for GitHub
// PRs/issues). Re-attaching a URL already on the task returns the existing link.
export async function addTaskLink(
  db: DB,
  userId: string,
  input: z.infer<typeof taskLinkInput>,
): Promise<TaskLink> {
  const data = taskLinkInput.parse(input)
  const url = normalizeUrl(data.url)
  if (!url) throw new Error(`Not a valid http(s) URL: "${data.url}"`)
  const [[task], [existing]] = await Promise.all([
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.id, data.taskId), eq(tasks.userId, userId)))
      .limit(1),
    db
      .select()
      .from(taskLinks)
      .where(and(eq(taskLinks.taskId, data.taskId), eq(taskLinks.userId, userId), eq(taskLinks.url, url)))
      .limit(1),
  ])
  if (!task) throw new Error('Task not found')
  if (existing) return toTaskLink(existing)
  const [held] = await db
    .select({ n: count() })
    .from(taskLinks)
    .where(and(eq(taskLinks.userId, userId), eq(taskLinks.taskId, data.taskId)))
  if ((held?.n ?? 0) >= TASK_LIST_MAX) throw new Error(`A task can hold up to ${TASK_LIST_MAX} links`)
  const meta = await fetchLinkMetadata(url)
  const row: TaskLinkRow = {
    id: newId('link'),
    taskId: data.taskId,
    userId,
    url,
    title: meta.title ?? linkTitleFallback(url),
    description: meta.description,
    siteName: meta.siteName,
    imageUrl: meta.imageUrl,
    faviconUrl: meta.faviconUrl,
    position: Date.now(),
    createdAt: new Date(),
  }
  await db.insert(taskLinks).values(row)
  return toTaskLink(row)
}

export async function deleteTaskLink(db: DB, userId: string, id: string): Promise<{ id: string }> {
  await db.delete(taskLinks).where(and(eq(taskLinks.id, id), eq(taskLinks.userId, userId)))
  return { id }
}
