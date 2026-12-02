// Service tests for recurring rules: what the task editor's Repeat chip sends,
// the materializer (catch-up, idempotency, pausing), the hourly cron, and
// stopping a rule. Same in-memory SQLite as tasks.test.ts.
import { DrizzleQueryError, eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import type { Task } from '@/lib/types'
import { addDays, todayInTimezone } from '@/lib/date'
import { TOOLS_BY_NAME } from '../mcp/tools'
import { createProject, deleteProject } from './projects'
import { listTags } from './tags'
import { freshDb } from './test-db'
import * as rec from './recurring'
import * as tasksSvc from './tasks'

const USER = 'user_test'
let db: DB
beforeEach(() => {
  db = freshDb()
})

const occurrences = (ruleId: string) =>
  db.select().from(schema.tasks).where(eq(schema.tasks.recurringId, ruleId)).orderBy(schema.tasks.dueDate)

// Exactly what the task editor's Repeat chip sends, then what the server fn does.
async function editorCreate(frequency: 'daily' | 'weekly' | 'monthly' | 'yearly', startDate: string, today: string) {
  const rule = await rec.createRecurring(db, USER, {
    title: 'Water the plants',
    notes: '',
    dueTime: null,
    priority: 'none',
    projectId: null,
    tags: [],
    recurrence: { frequency, interval: 1, startDate },
  })
  const { created } = await rec.runRecurring(db, USER, today)
  return { rule, created }
}

describe('repeat from the task editor', () => {
  it('daily from today: one task today, then one per day, idempotent', async () => {
    const { rule, created } = await editorCreate('daily', '2026-09-21', '2026-09-21')
    expect(created.map((t) => t.dueDate)).toEqual(['2026-09-21'])
    expect(created[0].recurringId).toBe(rule.id)
    expect(created[0].status).toBe('open')

    // Same day again (cron tick): nothing new.
    expect((await rec.runRecurring(db, USER, '2026-09-21')).created).toHaveLength(0)
    // Next day.
    expect((await rec.runRecurring(db, USER, '2026-09-22')).created.map((t) => t.dueDate)).toEqual(['2026-09-22'])
    // Three days of downtime catch up.
    expect((await rec.runRecurring(db, USER, '2026-09-25')).created.map((t) => t.dueDate)).toEqual([
      '2026-09-23',
      '2026-09-24',
      '2026-09-25',
    ])
    const [after] = await rec.listRecurring(db, USER)
    expect(after.nextDate).toBe('2026-09-26')
    expect(after.generatedCount).toBe(5)
    expect(await occurrences(rule.id)).toHaveLength(5)
  })

  it('future start date: nothing yet, appears on the day', async () => {
    const { created } = await editorCreate('daily', '2026-09-23', '2026-09-21')
    expect(created).toHaveLength(0)
    expect((await rec.runRecurring(db, USER, '2026-09-23')).created.map((t) => t.dueDate)).toEqual(['2026-09-23'])
  })

  it('weekly / monthly / yearly default to the start day', async () => {
    const w = await editorCreate('weekly', '2026-09-21', '2026-10-05')
    expect(w.created.map((t) => t.dueDate)).toEqual(['2026-09-21', '2026-09-28', '2026-10-05'])
    db = freshDb()
    const m = await editorCreate('monthly', '2026-01-31', '2026-04-30')
    expect(m.created.map((t) => t.dueDate)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
    db = freshDb()
    const y = await editorCreate('yearly', '2024-02-29', '2026-03-01')
    expect(y.created.map((t) => t.dueDate)).toEqual(['2024-02-29', '2025-02-28', '2026-02-28'])
  })

  it('completing or deleting an occurrence never brings it back', async () => {
    const { created } = await editorCreate('daily', '2026-09-21', '2026-09-21')
    await tasksSvc.setStatus(db, USER, created[0].id, 'done')
    expect((await rec.runRecurring(db, USER, '2026-09-21')).created).toHaveLength(0)
    await tasksSvc.deleteTask(db, USER, created[0].id)
    expect((await rec.runRecurring(db, USER, '2026-09-21')).created).toHaveLength(0)
    expect((await rec.runRecurring(db, USER, '2026-09-22')).created).toHaveLength(1)
  })

  it('a deleted project sends the rule and its future tasks to the Inbox', async () => {
    const p = await createProject(db, USER, { name: 'Home' })
    await rec.createRecurring(db, USER, {
      title: 'Trash out',
      projectId: p.id,
      recurrence: { frequency: 'daily', interval: 1, startDate: '2026-09-21' },
    })
    const first = await rec.runRecurring(db, USER, '2026-09-21')
    expect(first.created[0].projectId).toBe(p.id)
    await deleteProject(db, USER, p.id)
    const next = await rec.runRecurring(db, USER, '2026-09-22')
    expect(next.created[0].projectId).toBeNull()
  })
})

describe('hourly cron (runRecurringAllUsers)', () => {
  it('materializes due rules in the account timezone, skips paused ones', async () => {
    const today = todayInTimezone('UTC') // no user_prefs row, so UTC
    const a = await rec.createRecurring(db, USER, {
      title: 'Daily',
      projectId: null,
      recurrence: { frequency: 'daily', interval: 1, startDate: addDays(today, -1) },
    })
    const b = await rec.createRecurring(db, USER, {
      title: 'Paused',
      projectId: null,
      recurrence: { frequency: 'daily', interval: 1, startDate: today },
    })
    await rec.updateRecurring(db, USER, { id: b.id, paused: true }, today)

    expect(await rec.runRecurringAllUsers(db)).toEqual({ rulesRun: 1, created: 2, failed: 0 })
    expect(await rec.runRecurringAllUsers(db)).toEqual({ rulesRun: 0, created: 0, failed: 0 })
    expect((await occurrences(a.id)).map((t) => t.dueDate)).toEqual([addDays(today, -1), today])
    expect(await occurrences(b.id)).toHaveLength(0)
  })
})

describe('a failing rule', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const ruleRow = async (id: string) =>
    (await db.select().from(schema.recurringRules).where(eq(schema.recurringRules.id, id)))[0]

  it('the hourly cron runs every other rule, counts the failure and retries it next run', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const today = todayInTimezone('UTC') // no user_prefs rows, so UTC for both users
    const daily = { frequency: 'daily' as const, interval: 1, startDate: today }
    const before = await rec.createRecurring(db, USER, { title: 'Before', projectId: null, recurrence: daily })
    const broken = await rec.createRecurring(db, USER, { title: 'Secret plans', projectId: null, recurrence: daily })
    const after = await rec.createRecurring(db, 'user_other', { title: 'After', projectId: null, recurrence: daily })
    // A value the service never writes: createTask's schema refuses it, so this rule throws.
    await db.update(schema.recurringRules).set({ priority: 'urgent' }).where(eq(schema.recurringRules.id, broken.id))

    expect(await rec.runRecurringAllUsers(db)).toEqual({ rulesRun: 3, created: 2, failed: 1 })
    expect(await occurrences(before.id)).toHaveLength(1)
    expect(await occurrences(after.id)).toHaveLength(1)
    expect(await occurrences(broken.id)).toHaveLength(0)
    // The failed rule didn't move, so the next run tries it again.
    const stuck = await ruleRow(broken.id)
    expect([stuck.nextDate, stuck.generatedCount]).toEqual([today, 0])

    // Logged once, by rule and user id, without the rule's title.
    expect(errors).toHaveBeenCalledTimes(1)
    const line = String(errors.mock.calls[0][0])
    expect(line).toContain(broken.id)
    expect(line).toContain(USER)
    expect(line).not.toContain('Secret plans')

    await db.update(schema.recurringRules).set({ priority: 'none' }).where(eq(schema.recurringRules.id, broken.id))
    expect(await rec.runRecurringAllUsers(db)).toEqual({ rulesRun: 1, created: 1, failed: 0 })
    expect(await occurrences(broken.id)).toHaveLength(1)
  })

  it('a run on demand reports it, keeps what it made, and finishes the job next time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const daily = { frequency: 'daily' as const, interval: 1, startDate: '2026-09-21' }
    const rule = await rec.createRecurring(db, USER, { title: 'Water the plants', projectId: null, recurrence: daily })
    const other = await rec.createRecurring(db, USER, { title: 'Stretch', projectId: null, recurrence: daily })
    // The database refuses this rule's second occurrence, part-way through its catch-up.
    await db.run(
      sql.raw(
        `CREATE TRIGGER fail_one BEFORE INSERT ON tasks WHEN NEW.recurring_id = '${rule.id}' ` +
          `AND NEW.due_date = '2026-09-22' BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
      ),
    )

    const first = await rec.runRecurring(db, USER, '2026-09-23')
    expect(first.rulesRun).toBe(2)
    expect(first.failed).toEqual([rule.id])
    // What it made before failing is still reported.
    expect(first.created.filter((t) => t.recurringId === rule.id).map((t) => t.dueDate)).toEqual(['2026-09-21'])
    expect((await occurrences(other.id)).map((t) => t.dueDate)).toEqual(['2026-09-21', '2026-09-22', '2026-09-23'])
    const stuck = await ruleRow(rule.id)
    expect([stuck.nextDate, stuck.generatedCount]).toEqual(['2026-09-21', 0])

    await db.run(sql.raw('DROP TRIGGER fail_one'))
    const second = await rec.runRecurring(db, USER, '2026-09-23')
    expect(second.failed).toEqual([])
    expect(second.created.map((t) => t.dueDate)).toEqual(['2026-09-22', '2026-09-23'])
    // No second copy of the 21st, and the rule ends up where a clean run would have left it.
    expect((await occurrences(rule.id)).map((t) => t.dueDate)).toEqual(['2026-09-21', '2026-09-22', '2026-09-23'])
    const done = await ruleRow(rule.id)
    expect([done.nextDate, done.generatedCount]).toEqual(['2026-09-24', 3])
  })

  it('logs the driver error under a failed query, never the values it carried', () => {
    const cause = new Error('D1_ERROR: SQLITE_CONSTRAINT')
    const err = new DrizzleQueryError('insert into "tasks" ("title") values (?)', ['Secret plans'], cause)
    expect(rec.failureReason(err)).toBe('Error: D1_ERROR: SQLITE_CONSTRAINT')
    expect(rec.failureReason(new Error('Project not found: proj_1'))).toBe('Error: Project not found: proj_1')
    expect(rec.failureReason('boom')).toBe('unknown error')
  })
})

describe('stopping a rule (deleteRecurring)', () => {
  it('keeps the tasks it made and makes no more, on demand or from the cron', async () => {
    // Started yesterday, so without the stop both runs below would owe copies.
    const today = todayInTimezone('UTC')
    const yesterday = addDays(today, -1)
    const { rule, created } = await editorCreate('daily', yesterday, yesterday)
    expect(created).toHaveLength(1)

    await rec.deleteRecurring(db, USER, rule.id)

    expect(await rec.listRecurring(db, USER)).toEqual([])
    expect((await rec.runRecurring(db, USER, addDays(today, 1))).created).toHaveLength(0)
    expect(await rec.runRecurringAllUsers(db)).toEqual({ rulesRun: 0, created: 0, failed: 0 })
    const left = await db.select().from(schema.tasks)
    expect(left.map((t) => [t.id, t.recurringId])).toEqual([[created[0].id, null]])
  })

  it("leaves another account's rule alone", async () => {
    const { rule } = await editorCreate('daily', '2026-09-21', '2026-09-21')
    await rec.deleteRecurring(db, 'someone_else', rule.id)
    expect(await rec.listRecurring(db, USER)).toHaveLength(1)
    expect(await occurrences(rule.id)).toHaveLength(1)
  })
})

describe('MCP tools', () => {
  it('create, list, run, pause, delete', async () => {
    const ctx = { db, userId: USER, d1: undefined as never }
    const call = (name: string, args: unknown) => TOOLS_BY_NAME.get(name)!.handler(ctx, args)

    const rule = (await call('create_recurring', {
      title: 'Standup',
      projectId: null,
      dueTime: '09:00',
      tags: ['work'],
      recurrence: { frequency: 'weekly', weekdays: [1, 3, 5], startDate: '2026-09-21' },
    })) as rec.RecurringRule
    expect(rule.nextDate).toBe('2026-09-21')

    const run = (await call('run_recurring', { date: '2026-09-25' })) as { created: Task[] }
    const [work] = await listTags(db, USER)
    const named = (t: Task) => [t.dueDate, t.dueTime, t.tagIds.map((id) => (id === work.id ? work.name : id))]
    expect(run.created.map(named)).toEqual([
      ['2026-09-21', '09:00', ['work']],
      ['2026-09-23', '09:00', ['work']],
      ['2026-09-25', '09:00', ['work']],
    ])

    const paused = (await call('update_recurring', { id: rule.id, paused: true })) as rec.RecurringRule
    expect(paused.paused).toBe(true)
    expect(((await call('run_recurring', { date: '2026-10-09' })) as { created: Task[] }).created).toHaveLength(0)

    await call('delete_recurring', { id: rule.id })
    expect(await call('list_recurring', {})).toEqual([])
    // Materialized tasks survive as plain tasks.
    const left = await db.select().from(schema.tasks)
    expect(left).toHaveLength(3)
    expect(left.every((t) => t.recurringId === null)).toBe(true)
  })
})

describe('a create sent again', () => {
  const input = {
    title: 'Water the plants',
    notes: '',
    dueTime: null,
    priority: 'none' as const,
    projectId: null,
    tags: ['home'],
    recurrence: { frequency: 'daily' as const, interval: 1, startDate: '2026-09-21' },
  }

  it('lands once, with one first occurrence', async () => {
    // What the server fn does for each send: create, then materialize.
    const first = await rec.createRecurring(db, USER, input, { id: 'rec_retry' })
    await rec.runRecurring(db, USER, '2026-09-21')
    const again = await rec.createRecurring(db, USER, input, { id: 'rec_retry' })
    const { created } = await rec.runRecurring(db, USER, '2026-09-21')

    expect(first.id).toBe('rec_retry')
    expect(again).toEqual(await rec.getRecurring(db, USER, 'rec_retry'))
    expect(again.id).toBe('rec_retry')
    expect(created).toEqual([])
    expect(await rec.listRecurring(db, USER)).toHaveLength(1)
    expect((await occurrences('rec_retry')).map((t) => t.dueDate)).toEqual(['2026-09-21'])
    expect((await listTags(db, USER)).map((t) => t.name)).toEqual(['home'])
  })

  it("refuses an id that's someone else's rule", async () => {
    await rec.createRecurring(db, USER, input, { id: 'rec_retry' })

    await expect(rec.createRecurring(db, 'user_other', input, { id: 'rec_retry' })).rejects.toThrow(
      'Rule id already in use: rec_retry',
    )
    expect(await rec.listRecurring(db, 'user_other')).toEqual([])
  })
})
