// Recurring-task rules service, CRUD over `recurring_rules` plus the
// materializer that turns due rules into plain tasks (linked via
// tasks.recurring_id). Date math lives in src/lib/recurrence.ts; "today" is
// always resolved in the account timezone by the caller (MCP tool or cron).
import { DrizzleQueryError, and, asc, eq, isNotNull, lte } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { recurringRules, tags, tasks } from '@/db/schema'
import type { RecurringRuleRow } from '@/db/schema'
import type { Task } from '@/lib/types'
import { newId } from '@/lib/id'
import { TITLE_MAX } from '@/lib/constants'
import { isRealDate, todayInTimezone } from '@/lib/date'
import { firstOccurrence, nextOccurrence, type RecurrenceSpec } from '@/lib/recurrence'
import { createTask, projectIdField } from './tasks'
import { assertProject, projectExists } from './projects'
import { getTimezone } from './settings'
import { insertTagRows, resolveTagWrite, tagNameField } from './tags'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/

// Safety valve for catch-up after downtime: at most this many occurrences are
// materialized per rule per run; the rest land on the next run.
const MAX_CATCH_UP = 100

export const recurrenceInput = z.strictObject({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']).describe('How often the rule repeats.'),
  interval: z.number().int().min(1).max(365).optional().default(1).describe('Every N units (default 1).'),
  weekdays: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .optional()
    .describe("Weekly only: weekdays that fire, 0=Sunday … 6=Saturday. Defaults to startDate's weekday."),
  dayOfMonth: z
    .number()
    .int()
    .min(1)
    .max(31)
    .optional()
    .describe("Monthly only: day of month, clamped to short months. Defaults to startDate's day."),
  startDate: z
    .string()
    .regex(ISO_DATE, 'Use YYYY-MM-DD')
    .refine(isRealDate, 'No such day on the calendar')
    .describe('First day the rule can fire.'),
  endDate: z
    .string()
    .regex(ISO_DATE, 'Use YYYY-MM-DD')
    .optional()
    .describe('Last day the rule can fire (inclusive).'),
  endCount: z.number().int().min(1).optional().describe('Stop after N occurrences.'),
})

export const recurringInput = z.strictObject({
  title: z.string().trim().min(1).max(TITLE_MAX).describe('Title for each generated task.'),
  notes: z.string().max(10_000).optional().describe('Notes copied onto each occurrence.'),
  dueTime: z.string().regex(TIME_24H, 'Use 24h HH:MM').nullable().optional().describe('Due time "HH:MM".'),
  priority: z.enum(['none', 'low', 'medium', 'high']).optional(),
  projectId: projectIdField,
  tags: z
    .array(tagNameField)
    .optional()
    .describe("Tags by name, resolved like create_task's against the rule's project and handed to every occurrence."),
  tagIds: z.array(z.string()).optional().describe('Tags by id. With `tags` too, the set is both.'),
  recurrence: recurrenceInput,
})

export const recurringUpdateInput = z.strictObject({
  id: z.string(),
  title: z.string().trim().min(1).max(TITLE_MAX).optional(),
  notes: z.string().max(10_000).optional(),
  dueTime: z.string().regex(TIME_24H, 'Use 24h HH:MM').nullable().optional(),
  priority: z.enum(['none', 'low', 'medium', 'high']).optional(),
  projectId: z.string().nullable().optional(),
  tags: z.array(tagNameField).optional().describe('Replace the tag set, by name.'),
  tagIds: z.array(z.string()).optional().describe('Replace the tag set, by id.'),
  recurrence: recurrenceInput.optional().describe('Replace the schedule; future occurrences only.'),
  paused: z.boolean().optional().describe('Pause/resume materialization.'),
})

export type RecurringInput = z.infer<typeof recurringInput>
export type RecurringUpdateInput = z.infer<typeof recurringUpdateInput>

export interface RecurringRule {
  id: string
  title: string
  notes: string
  dueTime: string | null
  priority: string
  projectId: string | null
  /** The tags every occurrence gets, by id. */
  tagIds: string[]
  recurrence: {
    frequency: RecurrenceSpec['frequency']
    interval: number
    weekdays: number[] | null
    dayOfMonth: number | null
    startDate: string
    endDate: string | null
    endCount: number | null
  }
  paused: boolean
  nextDate: string | null
  generatedCount: number
  createdAt: number
  updatedAt: number
}

function parseJsonArray<T>(raw: string | null): T[] | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? (v as T[]) : null
  } catch {
    return null
  }
}

function toSpec(row: RecurringRuleRow): RecurrenceSpec {
  return {
    frequency: row.frequency as RecurrenceSpec['frequency'],
    interval: row.interval,
    weekdays: parseJsonArray<number>(row.weekdays),
    dayOfMonth: row.dayOfMonth,
    startDate: row.startDate,
    endDate: row.endDate,
  }
}

async function tagIdSet(db: DB, userId: string): Promise<Set<string>> {
  const rows = await db.select({ id: tags.id }).from(tags).where(eq(tags.userId, userId))
  return new Set(rows.map((t) => t.id))
}

// `live` is the user's tag ids: an id whose tag was deleted since drops out.
function toRule(row: RecurringRuleRow, live: Set<string>): RecurringRule {
  const tagIds = (parseJsonArray<string>(row.tagIds) ?? []).filter((id) => live.has(id))
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    dueTime: row.dueTime,
    priority: row.priority,
    projectId: row.projectId,
    tagIds,
    recurrence: {
      frequency: row.frequency as RecurrenceSpec['frequency'],
      interval: row.interval,
      weekdays: parseJsonArray<number>(row.weekdays),
      dayOfMonth: row.dayOfMonth,
      startDate: row.startDate,
      endDate: row.endDate,
      endCount: row.endCount,
    },
    paused: row.paused,
    nextDate: row.nextDate,
    generatedCount: row.generatedCount,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  }
}

export async function listRecurring(db: DB, userId: string): Promise<RecurringRule[]> {
  const [rows, live] = await Promise.all([
    db.select().from(recurringRules).where(eq(recurringRules.userId, userId)).orderBy(asc(recurringRules.createdAt)),
    tagIdSet(db, userId),
  ])
  return rows.map((row) => toRule(row, live))
}

export async function getRecurring(db: DB, userId: string, id: string): Promise<RecurringRule | null> {
  const [[row], live] = await Promise.all([
    db
      .select()
      .from(recurringRules)
      .where(and(eq(recurringRules.id, id), eq(recurringRules.userId, userId)))
      .limit(1),
    tagIdSet(db, userId),
  ])
  return row ? toRule(row, live) : null
}

// A create sent again with the id it was made with (a retry after the
// response got lost) gets the rule back as it is, so its tags and its
// occurrences don't land twice. The same id on someone else's rule is
// refused. Null when the id is new.
async function retriedRule(db: DB, userId: string, id: string): Promise<RecurringRule | null> {
  const [row] = await db
    .select({ userId: recurringRules.userId })
    .from(recurringRules)
    .where(eq(recurringRules.id, id))
    .limit(1)
  if (!row) return null
  if (row.userId !== userId) throw new Error(`Rule id already in use: ${id}`)
  return getRecurring(db, userId, id)
}

// `opts.id` is the web app's own id for a new rule, so a create it sends again
// answers with the rule already made. MCP callers omit it and get a fresh id.
export async function createRecurring(
  db: DB,
  userId: string,
  input: RecurringInput,
  opts: { id?: string } = {},
): Promise<RecurringRule> {
  const data = recurringInput.parse(input)
  if (opts.id) {
    const again = await retriedRule(db, userId, opts.id)
    if (again) return again
  }
  if (typeof data.projectId === 'string') await assertProject(db, userId, data.projectId)
  const r = data.recurrence
  const spec: RecurrenceSpec = {
    frequency: r.frequency,
    interval: r.interval,
    weekdays: r.weekdays ?? null,
    dayOfMonth: r.dayOfMonth ?? null,
    startDate: r.startDate,
    endDate: r.endDate ?? null,
  }
  const first = firstOccurrence(spec)
  if (!first) throw new Error('This schedule never fires (endDate before the first occurrence?).')
  const tagWrite = await resolveTagWrite(db, userId, {
    ids: data.tagIds,
    names: data.tags,
    current: [],
    projectId: data.projectId,
  })
  const now = new Date()
  const row: RecurringRuleRow = {
    id: opts.id ?? newId('rec'),
    userId,
    projectId: data.projectId,
    title: data.title,
    notes: data.notes ?? '',
    dueTime: data.dueTime ?? null,
    priority: data.priority ?? 'none',
    tagIds: JSON.stringify(tagWrite?.ids ?? []),
    frequency: r.frequency,
    interval: r.interval,
    weekdays: r.weekdays ? JSON.stringify(r.weekdays) : null,
    dayOfMonth: r.dayOfMonth ?? null,
    startDate: r.startDate,
    endDate: r.endDate ?? null,
    endCount: r.endCount ?? null,
    nextDate: first,
    generatedCount: 0,
    paused: false,
    createdAt: now,
    updatedAt: now,
  }
  // Tags its names made go in first, with the rule.
  try {
    await runBatch(db, [...insertTagRows(db, tagWrite?.created ?? []), db.insert(recurringRules).values(row)])
  } catch (e) {
    // Two sends of one create can overlap, the first still running when its
    // retry lands. The batch is all or nothing, so the send that lost finds
    // the winner's rule.
    const again = opts.id ? await getRecurring(db, userId, opts.id) : null
    if (again) return again
    throw e
  }
  return toRule(row, new Set(tagWrite?.ids ?? []))
}

// Rule edits affect future occurrences only: already-materialized tasks are
// plain tasks and stay as they are. When the schedule itself changes, next_date
// restarts from `today` (missed catch-up dates before an edit are dropped).
export async function updateRecurring(
  db: DB,
  userId: string,
  input: RecurringUpdateInput,
  today: string,
): Promise<RecurringRule> {
  const { id, recurrence, tags: names, tagIds, ...rest } = recurringUpdateInput.parse(input)
  const [existing] = await db
    .select()
    .from(recurringRules)
    .where(and(eq(recurringRules.id, id), eq(recurringRules.userId, userId)))
    .limit(1)
  if (!existing) throw new Error('Recurring rule not found')
  if (typeof rest.projectId === 'string') await assertProject(db, userId, rest.projectId)
  const tagWrite = await resolveTagWrite(db, userId, {
    ids: tagIds,
    names,
    current: parseJsonArray<string>(existing.tagIds) ?? [],
    projectId: rest.projectId !== undefined ? rest.projectId : existing.projectId,
  })

  const patch: Partial<RecurringRuleRow> = { updatedAt: new Date() }
  if (rest.title !== undefined) patch.title = rest.title
  if (rest.notes !== undefined) patch.notes = rest.notes
  if (rest.dueTime !== undefined) patch.dueTime = rest.dueTime
  if (rest.priority !== undefined) patch.priority = rest.priority
  if (rest.projectId !== undefined) patch.projectId = rest.projectId
  if (tagWrite) patch.tagIds = JSON.stringify(tagWrite.ids)
  if (rest.paused !== undefined) patch.paused = rest.paused
  if (recurrence) {
    const spec: RecurrenceSpec = {
      frequency: recurrence.frequency,
      interval: recurrence.interval,
      weekdays: recurrence.weekdays ?? null,
      dayOfMonth: recurrence.dayOfMonth ?? null,
      startDate: recurrence.startDate,
      endDate: recurrence.endDate ?? null,
    }
    patch.frequency = recurrence.frequency
    patch.interval = recurrence.interval
    patch.weekdays = recurrence.weekdays ? JSON.stringify(recurrence.weekdays) : null
    patch.dayOfMonth = recurrence.dayOfMonth ?? null
    patch.startDate = recurrence.startDate
    patch.endDate = recurrence.endDate ?? null
    patch.endCount = recurrence.endCount ?? null
    patch.nextDate =
      recurrence.endCount !== undefined && existing.generatedCount >= recurrence.endCount
        ? null
        : firstOccurrence(spec, today)
  }
  await runBatch(db, [
    ...insertTagRows(db, tagWrite?.created ?? []),
    db
      .update(recurringRules)
      .set(patch)
      .where(and(eq(recurringRules.id, id), eq(recurringRules.userId, userId))),
  ])
  const updated = await getRecurring(db, userId, id)
  if (!updated) throw new Error('Recurring rule not found')
  return updated
}

// Delete a rule. Its already-materialized tasks survive as plain tasks (their
// recurring_id is cleared). One batch, so a failure can't leave the rule alive
// with its tasks already unlinked.
export async function deleteRecurring(db: DB, userId: string, id: string): Promise<{ id: string }> {
  await runBatch(db, [
    db
      .update(tasks)
      .set({ recurringId: null })
      .where(and(eq(tasks.userId, userId), eq(tasks.recurringId, id))),
    db.delete(recurringRules).where(and(eq(recurringRules.id, id), eq(recurringRules.userId, userId))),
  ])
  return { id }
}

// Materialize one rule up to `today` (inclusive), pushing each task onto `out`
// as it's made. Idempotent: an occurrence is skipped if a task for (rule,
// dueDate) already exists. The rule's next_date only moves in the last write,
// so a throw leaves it where it was, and the retry skips the occurrences made
// before the throw.
async function materializeRule(db: DB, rule: RecurringRuleRow, today: string, out: Task[]): Promise<void> {
  const spec = toSpec(rule)
  // A rule can point at a project that no longer exists (rows predating the
  // dangling-reference cleanup): materialize into the Inbox rather than failing.
  const projectId =
    rule.projectId && (await projectExists(db, rule.userId, rule.projectId)) ? rule.projectId : null
  let cursor: string | null = rule.nextDate
  let count = rule.generatedCount
  let steps = 0

  while (
    cursor &&
    cursor <= today &&
    steps < MAX_CATCH_UP &&
    (rule.endCount === null || count < rule.endCount)
  ) {
    const [dupe] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.recurringId, rule.id), eq(tasks.dueDate, cursor)))
      .limit(1)
    if (!dupe) {
      const task = await createTask(
        db,
        rule.userId,
        {
          title: rule.title,
          notes: rule.notes || undefined,
          dueDate: cursor,
          dueTime: rule.dueTime,
          priority: rule.priority as 'none' | 'low' | 'medium' | 'high',
          projectId,
          // A tag deleted since just drops out: createTask ignores ids that
          // aren't the user's tags.
          tagIds: parseJsonArray<string>(rule.tagIds) ?? [],
        },
        { recurringId: rule.id },
      )
      out.push(task)
    }
    count++
    cursor = nextOccurrence(spec, cursor)
    steps++
  }
  if (rule.endCount !== null && count >= rule.endCount) cursor = null

  await db
    .update(recurringRules)
    .set({ nextDate: cursor, generatedCount: count, updatedAt: new Date() })
    .where(eq(recurringRules.id, rule.id))
}

// What a failed rule's log line says about the error. A DrizzleQueryError's
// message lists the query's bound values (a task's title and notes among
// them), so only the driver error underneath it is shown.
export function failureReason(err: unknown): string {
  const shown = err instanceof DrizzleQueryError ? err.cause : err
  return shown instanceof Error ? `${shown.name}: ${shown.message}` : 'unknown error'
}

// One bad rule must never stall the others: its failure is logged by rule and
// user id only (never its title or notes) and the run carries on.
function logRuleFailure(rule: RecurringRuleRow, err: unknown) {
  console.error(`[recurring] rule ${rule.id} (user ${rule.userId}) failed: ${failureReason(err)}`)
}

// Materialize every due rule for one user (the on-demand `run_recurring` tool,
// and the web app right after it saves a new rule). A rule that fails is
// listed in `failed` and logged; the others still run.
export async function runRecurring(
  db: DB,
  userId: string,
  today: string,
): Promise<{ date: string; rulesRun: number; created: Task[]; failed: string[] }> {
  const due = await db
    .select()
    .from(recurringRules)
    .where(
      and(
        eq(recurringRules.userId, userId),
        eq(recurringRules.paused, false),
        isNotNull(recurringRules.nextDate),
        lte(recurringRules.nextDate, today),
      ),
    )
  const created: Task[] = []
  const failed: string[] = []
  for (const rule of due) {
    try {
      await materializeRule(db, rule, today, created)
    } catch (err) {
      failed.push(rule.id)
      logRuleFailure(rule, err)
    }
  }
  return { date: today, rulesRun: due.length, created, failed }
}

// Materialize every due rule for every user: the hourly Cron Trigger entry
// point. "Today" is resolved per user in their account timezone, so a rule
// fires within an hour of the user's local midnight. `failed` counts the rules
// that threw (including on looking up their user's timezone); each keeps its
// next_date, so the next hour tries it again.
export async function runRecurringAllUsers(
  db: DB,
): Promise<{ rulesRun: number; created: number; failed: number }> {
  const candidates = await db
    .select()
    .from(recurringRules)
    .where(and(eq(recurringRules.paused, false), isNotNull(recurringRules.nextDate)))
  const todayByUser = new Map<string, string>()
  const created: Task[] = []
  let rulesRun = 0
  let failed = 0
  for (const rule of candidates) {
    try {
      let today = todayByUser.get(rule.userId)
      if (!today) {
        today = todayInTimezone(await getTimezone(db, rule.userId))
        todayByUser.set(rule.userId, today)
      }
      if (!rule.nextDate || rule.nextDate > today) continue
      rulesRun++
      await materializeRule(db, rule, today, created)
    } catch (err) {
      failed++
      logRuleFailure(rule, err)
    }
  }
  return { rulesRun, created: created.length, failed }
}
