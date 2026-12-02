// Service-layer tests for the task lifecycle and the dependency graph, the two
// places where a silent regression corrupts data rather than just the UI.
// They run against a real (in-memory) SQLite built from the shipped migrations,
// so schema drift fails here instead of in production.
import { eq, inArray, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { TASK_LIST_MAX } from '@/lib/constants'
import type { Task } from '@/lib/types'
import { TOOLS_BY_NAME } from '../mcp/tools'
import { createProject } from './projects'
import { renameTag } from './tags'
import { freshDb } from './test-db'
import * as svc from './tasks'

const USER = 'user_test'

// D1 rejects a statement with more than 100 bound parameters; this SQLite
// allows thousands. Track the widest one so tests can hold queries to D1's cap.
let widestQuery = 0

let db: DB
beforeEach(() => {
  db = freshDb((params) => {
    widestQuery = Math.max(widestQuery, params.length)
  })
  widestQuery = 0
})

const newTask = (title: string) => svc.createTask(db, USER, { title, projectId: null })

// A related pair is one row, with either task in either column.
const relate = (taskId: string, relatedId: string) =>
  db.insert(schema.taskRelations).values({ taskId, relatedId, userId: USER, createdAt: new Date() })

describe('status', () => {
  it('cancelling closes a task without counting it as done', async () => {
    const t = await newTask('Ship the thing')
    const cancelled = await svc.setStatus(db, USER, t.id, 'cancelled', 'scope dropped')

    expect(cancelled.status).toBe('cancelled')
    // Closed, so it leaves the open lists and the agenda…
    expect(cancelled.completed).toBe(true)
    // …but it is not an accomplishment.
    expect(cancelled.completedAt).toBeNull()
    expect(cancelled.cancelledAt).not.toBeNull()
    expect(cancelled.cancelReason).toBe('scope dropped')
  })

  it('reopening clears the cancellation', async () => {
    const t = await newTask('Ship the thing')
    await svc.setStatus(db, USER, t.id, 'cancelled', 'nope')
    const reopened = await svc.setStatus(db, USER, t.id, 'open')

    expect(reopened.status).toBe('open')
    expect(reopened.completed).toBe(false)
    expect(reopened.cancelledAt).toBeNull()
    expect(reopened.cancelReason).toBeNull()
  })

  it('starting a task keeps it open, and finishing it closes it normally', async () => {
    const t = await newTask('Write the post')
    const started = await svc.setStatus(db, USER, t.id, 'in_progress')

    expect(started.status).toBe('in_progress')
    // Still actionable, so it stays out of every closed count.
    expect(started.completed).toBe(false)
    expect(started.completedAt).toBeNull()
    expect(started.cancelledAt).toBeNull()

    const done = await svc.setStatus(db, USER, t.id, 'done')
    expect(done.status).toBe('done')
    expect(done.completed).toBe(true)
    expect(done.completedAt).not.toBeNull()
  })

  it('lists an in-progress task as open, and on its own', async () => {
    const started = await newTask('Started')
    await newTask('Open')
    const done = await newTask('Done')
    await svc.setStatus(db, USER, started.id, 'in_progress')
    await svc.setStatus(db, USER, done.id, 'done')

    expect((await svc.listTasks(db, USER, { completed: false })).map((t) => t.title)).toEqual(['Started', 'Open'])
    expect((await svc.listTasks(db, USER, { status: 'in_progress' })).map((t) => t.title)).toEqual(['Started'])
  })

  it('separates done from cancelled when filtering', async () => {
    const done = await newTask('Done')
    const cancelled = await newTask('Cancelled')
    await newTask('Open')
    await svc.setStatus(db, USER, done.id, 'done')
    await svc.setStatus(db, USER, cancelled.id, 'cancelled')

    expect((await svc.listTasks(db, USER, { status: 'done' })).map((t) => t.title)).toEqual(['Done'])
    expect((await svc.listTasks(db, USER, { status: 'cancelled' })).map((t) => t.title)).toEqual(['Cancelled'])
    // `completed` is the closed-ness question, so it still spans both.
    expect(await svc.listTasks(db, USER, { completed: true })).toHaveLength(2)
    expect((await svc.listTasks(db, USER, { status: ['open', 'done'] })).map((t) => t.title).sort()).toEqual([
      'Done',
      'Open',
    ])
  })

  it('cancels a whole batch with one shared reason', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const res = await svc.bulkCompleteTasks(db, USER, {
      ids: [a.id, b.id],
      status: 'cancelled',
      reason: 'client pulled out',
    })

    expect(res.status).toBe('cancelled')
    expect(res.errors).toEqual([])
    const cancelled = await svc.listTasks(db, USER, { status: 'cancelled' })
    expect(cancelled).toHaveLength(2)
    expect(cancelled.every((t) => t.cancelReason === 'client pulled out')).toBe(true)
  })
})

describe('inline subtasks', () => {
  it('creates the checklist with the task', async () => {
    const t = await svc.createTask(db, USER, {
      title: 'Launch',
      projectId: null,
      subtasks: ['Write copy', 'Pick a photo', 'Schedule it'],
    })

    expect(t.subtaskTotal).toBe(3)
    expect((await svc.listSubtasks(db, USER, t.id)).map((s) => s.title)).toEqual([
      'Write copy',
      'Pick a photo',
      'Schedule it',
    ])
  })

  it('renames an item and keeps its place and its tick', async () => {
    const t = await svc.createTask(db, USER, { title: 'Launch', projectId: null, subtasks: ['Write copy', 'Pick a photo'] })
    const [first] = await svc.listSubtasks(db, USER, t.id)
    await svc.setSubtaskCompleted(db, USER, first.id, true)

    await svc.renameSubtask(db, USER, { id: first.id, title: 'Write the copy' })

    const items = await svc.listSubtasks(db, USER, t.id)
    expect(items.map((s) => s.title)).toEqual(['Write the copy', 'Pick a photo'])
    expect(items[0].completed).toBe(true)
  })

  it("won't rename another user's item", async () => {
    const t = await svc.createTask(db, USER, { title: 'Launch', projectId: null, subtasks: ['Write copy'] })
    const [item] = await svc.listSubtasks(db, USER, t.id)

    await svc.renameSubtask(db, 'user_other', { id: item.id, title: 'Hijacked' })

    expect((await svc.listSubtasks(db, USER, t.id))[0].title).toBe('Write copy')
  })

  it('turns down an empty name', async () => {
    const t = await svc.createTask(db, USER, { title: 'Launch', projectId: null, subtasks: ['Write copy'] })
    const [item] = await svc.listSubtasks(db, USER, t.id)

    await expect(svc.renameSubtask(db, USER, { id: item.id, title: '' })).rejects.toThrow()
  })

  it('refuses a checklist item for a task that is not there', async () => {
    await expect(svc.addSubtask(db, USER, { taskId: 'task_missing', title: 'Orphan' })).rejects.toThrow(
      'Task not found',
    )
    expect(await db.select().from(schema.subtasks)).toHaveLength(0)
  })

  it("refuses a checklist item on another user's task", async () => {
    const theirs = await svc.createTask(db, 'user_other', { title: 'Theirs', projectId: null })

    await expect(svc.addSubtask(db, USER, { taskId: theirs.id, title: 'Sneaky' })).rejects.toThrow('Task not found')
    // Their task counts every item filed under its id, so a stray one would show up there.
    expect((await svc.getTask(db, 'user_other', theirs.id))!.subtaskTotal).toBe(0)
  })
})

describe('week-level tasks', () => {
  const weekTask = (title: string, dueWeek: string) => svc.createTask(db, USER, { title, projectId: null, dueWeek })

  it('stores the Monday of the week it was given', async () => {
    const t = await weekTask('Book the venue', '2026-09-24')

    expect(t).toMatchObject({ dueWeek: '2026-09-21', dueDate: null, dueTime: null })
    expect((await svc.getTask(db, USER, t.id))!.dueWeek).toBe('2026-09-21')
  })

  it('lets a date and a week replace each other', async () => {
    const t = await svc.createTask(db, USER, { title: 'Call', projectId: null, dueDate: '2026-09-22', dueTime: '09:00' })

    const weekly = await svc.updateTask(db, USER, { id: t.id, dueWeek: '2026-10-01' })
    expect(weekly).toMatchObject({ dueWeek: '2026-09-28', dueDate: null, dueTime: null })
    const dated = await svc.updateTask(db, USER, { id: t.id, dueDate: '2026-09-30' })
    expect(dated).toMatchObject({ dueDate: '2026-09-30', dueWeek: null })
  })

  it('rejects a date and a week at once', async () => {
    const both = { dueDate: '2026-09-22', dueWeek: '2026-09-21' }
    await expect(svc.createTask(db, USER, { title: 'Both', projectId: null, ...both })).rejects.toThrow(/not both/)

    const t = await newTask('Plain')
    await expect(svc.updateTask(db, USER, { id: t.id, ...both })).rejects.toThrow(/not both/)
    expect((await svc.getTask(db, USER, t.id))!).toMatchObject({ dueDate: null, dueWeek: null })
  })

  it('rejects a time on a week-level task', async () => {
    await expect(
      svc.createTask(db, USER, { title: 'Timed', projectId: null, dueWeek: '2026-09-21', dueTime: '09:00' }),
    ).rejects.toThrow(/no time of day/)

    const t = await weekTask('Timed later', '2026-09-21')
    await expect(svc.updateTask(db, USER, { id: t.id, dueTime: '09:00' })).rejects.toThrow(/no time of day/)
    // A day that comes with the time takes it off the week, so that's fine.
    const dated = await svc.updateTask(db, USER, { id: t.id, dueDate: '2026-09-22', dueTime: '09:00' })
    expect(dated).toMatchObject({ dueDate: '2026-09-22', dueTime: '09:00', dueWeek: null })
  })

  it('filters by week, and counts a week as scheduled', async () => {
    await weekTask('Week', '2026-09-21')
    await svc.createTask(db, USER, { title: 'Dated', projectId: null, dueDate: '2026-09-22' })
    await newTask('Someday')

    expect((await svc.listTasks(db, USER, { dueWeek: '2026-09-25' })).map((t) => t.title)).toEqual(['Week'])
    expect((await svc.listTasks(db, USER, { noDueDate: true })).map((t) => t.title)).toEqual(['Someday'])
    expect((await svc.listTasks(db, USER, { noDueDate: false })).map((t) => t.title)).toEqual(['Dated', 'Week'])
  })

  it('puts a week in the agenda as overdue once it has ended, not while it runs', async () => {
    const past = await weekTask('Last week', '2026-09-07')
    await weekTask('This week', '2026-09-14')
    const agenda = TOOLS_BY_NAME.get('agenda')!
    const res = (await agenda.handler(
      { db, userId: USER, d1: undefined as never },
      { date: '2026-09-20', timezone: 'UTC' },
    )) as { overdue: Task[]; today: Task[]; blocked: Task[] }

    expect(res.overdue.map((t) => t.id)).toEqual([past.id])
    expect(res.today).toEqual([])
  })

  it('surfaces an in-progress task in the agenda whatever its date', async () => {
    const started = await svc.createTask(db, USER, {
      title: 'Started',
      projectId: null,
      dueDate: '2026-09-28',
    })
    await svc.setStatus(db, USER, started.id, 'in_progress')
    const agenda = TOOLS_BY_NAME.get('agenda')!
    const res = (await agenda.handler(
      { db, userId: USER, d1: undefined as never },
      { date: '2026-09-20', timezone: 'UTC' },
    )) as { inProgress: Task[]; overdue: Task[]; today: Task[] }

    expect(res.inProgress.map((t) => t.id)).toEqual([started.id])
    // Due next week, so it isn't overdue or due today.
    expect(res.overdue).toEqual([])
    expect(res.today).toEqual([])

    const whoami = TOOLS_BY_NAME.get('whoami')!
    const me = (await whoami.handler({ db, userId: USER, d1: undefined as never }, {})) as {
      openTasks: number
      inProgressTasks: number
    }
    expect(me.inProgressTasks).toBe(1)
    expect(me.openTasks).toBe(1)
  })
})

describe('due time', () => {
  const timed = () =>
    svc.createTask(db, USER, { title: 'Call', projectId: null, dueDate: '2026-09-22', dueTime: '09:00' })

  it('clears the time with the date', async () => {
    const t = await timed()

    const cleared = await svc.updateTask(db, USER, { id: t.id, dueDate: null })
    expect(cleared).toMatchObject({ dueDate: null, dueTime: null })
  })

  it('keeps a time the same write asks for, and a time given on its own', async () => {
    const t = await timed()

    const kept = await svc.updateTask(db, USER, { id: t.id, dueDate: null, dueTime: '09:00' })
    expect(kept).toMatchObject({ dueDate: null, dueTime: '09:00' })
    // Moving to a day keeps the time too.
    const moved = await svc.updateTask(db, USER, { id: t.id, dueDate: '2026-09-23' })
    expect(moved).toMatchObject({ dueDate: '2026-09-23', dueTime: '09:00' })
    // Quick add makes these: "standup 9:30" has a time and no day.
    const standup = await svc.createTask(db, USER, { title: 'Standup', projectId: null, dueTime: '09:30' })
    expect(standup).toMatchObject({ dueDate: null, dueTime: '09:30' })
  })
})

describe('bulk delete', () => {
  it('reports unknown ids and still deletes the rest', async () => {
    const a = await newTask('A')
    const res = await svc.bulkDeleteTasks(db, USER, { ids: [a.id, 'task_nope'] })

    expect(res.deleted.map((d) => d.id)).toEqual([a.id])
    expect(res.errors).toHaveLength(1)
    expect(res.errors[0]!.index).toBe(1)
    expect(await svc.listTasks(db, USER)).toHaveLength(0)
  })

  it('does not report a cascade-deleted sub-task as missing, at any depth', async () => {
    const parent = await newTask('Parent')
    const child = await svc.createTask(db, USER, { title: 'Child', projectId: null, parentId: parent.id })
    const grandchild = await svc.createTask(db, USER, { title: 'Grandchild', projectId: null, parentId: child.id })
    const res = await svc.bulkDeleteTasks(db, USER, {
      ids: [parent.id, child.id, grandchild.id],
      deleteChildren: true,
    })

    expect(res.errors).toEqual([])
    expect(res.deleted.map((d) => d.id)).toEqual([parent.id, child.id, grandchild.id])
    expect(res.deletedChildren).toBe(2)
    expect(await svc.listTasks(db, USER)).toHaveLength(0)
  })
})

describe('dependencies', () => {
  it('marks a task blocked until its blocker closes', async () => {
    const name = await newTask('Decide the name')
    const site = await newTask('Build the site')
    const blocked = await svc.addDependency(db, USER, { taskId: site.id, blockedById: name.id })

    expect(blocked.blockedBy).toEqual([name.id])
    expect(blocked.blocked).toBe(true)
    expect((await svc.getTask(db, USER, name.id))!.blocks).toEqual([site.id])

    // Starting the blocker doesn't settle it, so the dependent stays blocked.
    await svc.setStatus(db, USER, name.id, 'in_progress')
    expect((await svc.getTask(db, USER, site.id))!.blocked).toBe(true)

    // A cancelled blocker is settled too, it stops holding anything up.
    await svc.setStatus(db, USER, name.id, 'cancelled')
    expect((await svc.getTask(db, USER, site.id))!.blocked).toBe(false)
  })

  it('releases a dependent once the blocker it was working on is done', async () => {
    const blocker = await newTask('Blocker')
    const dependent = await newTask('Dependent')
    await svc.addDependency(db, USER, { taskId: dependent.id, blockedById: blocker.id })
    await svc.setStatus(db, USER, blocker.id, 'in_progress')

    expect((await svc.getTask(db, USER, dependent.id))!.blocked).toBe(true)
    await svc.setStatus(db, USER, blocker.id, 'done')
    expect((await svc.getTask(db, USER, dependent.id))!.blocked).toBe(false)
  })

  it('rejects self-links and cycles', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const c = await newTask('C')
    await svc.addDependency(db, USER, { taskId: b.id, blockedById: a.id })
    await svc.addDependency(db, USER, { taskId: c.id, blockedById: b.id })

    await expect(svc.addDependency(db, USER, { taskId: a.id, blockedById: a.id })).rejects.toThrow(/itself/)
    // a → b → c would close the loop back onto a.
    await expect(svc.addDependency(db, USER, { taskId: a.id, blockedById: c.id })).rejects.toThrow(/cycle/)
  })

  it('replaces the blocker set through update_task and filters on blocked', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const target = await newTask('Target')

    await svc.updateTask(db, USER, { id: target.id, blockedBy: [a.id, b.id] })
    expect((await svc.getTask(db, USER, target.id))!.blockedBy.sort()).toEqual([a.id, b.id].sort())
    expect((await svc.listTasks(db, USER, { blocked: true })).map((t) => t.id)).toEqual([target.id])

    await svc.updateTask(db, USER, { id: target.id, blockedBy: [] })
    expect((await svc.getTask(db, USER, target.id))!.blocked).toBe(false)
    expect(await svc.listTasks(db, USER, { blocked: true })).toHaveLength(0)
  })

  it('drops edges when either side is deleted', async () => {
    const blocker = await newTask('Blocker')
    const waiting = await newTask('Waiting')
    await svc.addDependency(db, USER, { taskId: waiting.id, blockedById: blocker.id })

    await svc.deleteTask(db, USER, blocker.id)
    const after = await svc.getTask(db, USER, waiting.id)
    expect(after!.blockedBy).toEqual([])
    expect(after!.blocked).toBe(false)
  })

  it('only adds and removes the edges that changed', async () => {
    const [a, b, c, target] = await Promise.all(['A', 'B', 'C', 'Target'].map(newTask))
    await svc.updateTask(db, USER, { id: target.id, blockedBy: [a.id, b.id] })

    const updated = await svc.updateTask(db, USER, { id: target.id, blockedBy: [b.id, c.id] })
    expect(updated.blockedBy.sort()).toEqual([b.id, c.id].sort())
    expect((await svc.getTask(db, USER, a.id))!.blocks).toEqual([])
    expect((await svc.getTask(db, USER, c.id))!.blocks).toEqual([target.id])
  })

  it('rejects a cycle through update_task and keeps the old edges', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const c = await newTask('C')
    await svc.updateTask(db, USER, { id: b.id, blockedBy: [a.id] })
    await svc.updateTask(db, USER, { id: a.id, blockedBy: [c.id] })

    await expect(svc.updateTask(db, USER, { id: a.id, blockedBy: [c.id, b.id] })).rejects.toThrow(/cycle/)
    expect((await svc.getTask(db, USER, a.id))!.blockedBy).toEqual([c.id])
  })

  it('saves nothing from an update whose blocker is refused', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    await svc.updateTask(db, USER, { id: b.id, blockedBy: [a.id] })

    // b waits on a, so a can't wait on b.
    await expect(svc.updateTask(db, USER, { id: a.id, title: 'Renamed', blockedBy: [b.id] })).rejects.toThrow(
      /cycle/,
    )
    await expect(
      svc.updateTask(db, USER, { id: a.id, title: 'Renamed', blockedBy: ['task_missing'] }),
    ).rejects.toThrow('Blocking task not found: task_missing')
    expect((await svc.getTask(db, USER, a.id))!.title).toBe('A')
  })

  it('keeps an edge that a refused update would have dropped', async () => {
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(newTask))
    await svc.updateTask(db, USER, { id: b.id, blockedBy: [a.id] })
    await svc.updateTask(db, USER, { id: a.id, blockedBy: [c.id] })

    await expect(svc.updateTask(db, USER, { id: a.id, blockedBy: [b.id] })).rejects.toThrow(/cycle/)
    expect((await svc.getTask(db, USER, a.id))!.blockedBy).toEqual([c.id])
  })

  it('reads a blocker outside the listed rows', async () => {
    const proj = await createProject(db, USER, { name: 'Elsewhere' })
    const blocker = await svc.createTask(db, USER, { title: 'Blocker', projectId: proj.id })
    const waiting = await newTask('Waiting')
    await svc.addDependency(db, USER, { taskId: waiting.id, blockedById: blocker.id })

    const inbox = await svc.listTasks(db, USER, { projectId: null })
    expect(inbox.map((t) => [t.title, t.blocked])).toEqual([['Waiting', true]])

    await svc.setStatus(db, USER, blocker.id, 'done')
    expect((await svc.listTasks(db, USER, { projectId: null }))[0]!.blocked).toBe(false)
  })
})

describe('related tasks', () => {
  it('lists a pair on both of its tasks', async () => {
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(newTask))
    await relate(a.id, b.id)
    await relate(b.id, c.id)

    expect((await svc.getTask(db, USER, b.id))!.related).toEqual([a.id, c.id])
    expect((await svc.getTask(db, USER, a.id))!.related).toEqual([b.id])
    expect((await svc.getTask(db, USER, c.id))!.related).toEqual([b.id])
    expect(a.related).toEqual([])
  })

  const relatedOf = (rows: Task[]) => new Map(rows.map((t) => [t.id, t.related] as const))
  const pairs = () => db.select().from(schema.taskRelations)

  it('shows a new link on both tasks', async () => {
    const [a, b] = await Promise.all(['A', 'B'].map(newTask))
    const rows = await svc.addRelation(db, USER, { taskId: a.id, relatedId: b.id })

    expect(relatedOf(rows)).toEqual(
      new Map([
        [a.id, [b.id]],
        [b.id, [a.id]],
      ]),
    )
  })

  it('keeps one row when a pair is related twice, or from the other end', async () => {
    const [a, b] = await Promise.all(['A', 'B'].map(newTask))
    await svc.addRelation(db, USER, { taskId: a.id, relatedId: b.id })
    await svc.addRelation(db, USER, { taskId: a.id, relatedId: b.id })
    await svc.addRelation(db, USER, { taskId: b.id, relatedId: a.id })

    expect(await pairs()).toHaveLength(1)
    expect((await svc.getTask(db, USER, a.id))!.related).toEqual([b.id])
  })

  it("rejects itself, an unknown task and another account's task", async () => {
    const a = await newTask('A')
    const theirs = await svc.createTask(db, 'user_other', { title: 'Theirs', projectId: null })

    await expect(svc.addRelation(db, USER, { taskId: a.id, relatedId: a.id })).rejects.toThrow(/itself/)
    await expect(svc.addRelation(db, USER, { taskId: a.id, relatedId: 'task_nope' })).rejects.toThrow(
      /not found: task_nope/,
    )
    await expect(svc.addRelation(db, USER, { taskId: a.id, relatedId: theirs.id })).rejects.toThrow(/not found/)
    await expect(svc.addRelation(db, 'user_other', { taskId: theirs.id, relatedId: a.id })).rejects.toThrow(
      /not found/,
    )
    expect(await pairs()).toHaveLength(0)
  })

  it('crosses projects and reaches closed tasks, and blocks nothing', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const open = await newTask('Open')
    const done = await svc.createTask(db, USER, { title: 'Done', projectId: work.id })
    await svc.setStatus(db, USER, done.id, 'done')

    const rows = new Map((await svc.addRelation(db, USER, { taskId: open.id, relatedId: done.id })).map((t) => [t.id, t]))
    expect(rows.get(open.id)).toMatchObject({ related: [done.id], projectId: null, status: 'open', blocked: false })
    expect(rows.get(done.id)).toMatchObject({ related: [open.id], projectId: work.id, status: 'done', blocks: [] })
  })

  it('removes a link from either end, and only for its own account', async () => {
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(newTask))
    await svc.addRelation(db, USER, { taskId: a.id, relatedId: b.id })
    await svc.addRelation(db, USER, { taskId: a.id, relatedId: c.id })

    await svc.removeRelation(db, 'user_other', { taskId: a.id, relatedId: b.id })
    expect(await pairs()).toHaveLength(2)

    const rows = await svc.removeRelation(db, USER, { taskId: b.id, relatedId: a.id })
    expect(relatedOf(rows)).toEqual(
      new Map([
        [a.id, [c.id]],
        [b.id, []],
      ]),
    )
    // Gone already, so removing it again changes nothing.
    await svc.removeRelation(db, USER, { taskId: a.id, relatedId: b.id })
    expect(await pairs()).toHaveLength(1)
  })

  it('drops the link when either task is deleted, alone, with a sub-tree or in bulk', async () => {
    const [a, b, c, d, e] = await Promise.all(['A', 'B', 'C', 'D', 'E'].map(newTask))
    const parent = await newTask('Parent')
    const child = await svc.createTask(db, USER, { title: 'Child', projectId: null, parentId: parent.id })
    await svc.addRelation(db, USER, { taskId: a.id, relatedId: b.id })
    await svc.addRelation(db, USER, { taskId: c.id, relatedId: child.id })
    await svc.addRelation(db, USER, { taskId: d.id, relatedId: e.id })

    // The larger id of a pair is stored as related_id, the smaller as task_id.
    const [, second] = [a.id, b.id].sort()
    const [first] = [d.id, e.id].sort()
    await svc.deleteTask(db, USER, second)
    await svc.deleteTask(db, USER, parent.id, { deleteChildren: true })
    await svc.bulkDeleteTasks(db, USER, { ids: [first] })

    expect(await pairs()).toHaveLength(0)
    const left = await svc.listTasks(db, USER)
    expect(left).toHaveLength(3)
    expect(left.every((t) => t.related.length === 0)).toBe(true)
  })

  it('replaces the set through update_task, writing only what changed', async () => {
    // In id order, so the target sits in related_id for the pairs below it and
    // in task_id for the ones above it.
    const ids = (await Promise.all(['A', 'B', 'C', 'D', 'E'].map(newTask))).map((t) => t.id).sort()
    const [low1, low2, target, high1, high2] = ids
    await svc.addRelation(db, USER, { taskId: target, relatedId: low1 })
    await svc.addRelation(db, USER, { taskId: target, relatedId: high1 })
    const rowOf = async (relatedId: string) =>
      (
        await db
          .select({ rowid: sql<number>`rowid` })
          .from(schema.taskRelations)
          .where(eq(schema.taskRelations.relatedId, relatedId))
      )[0]?.rowid
    const kept = await rowOf(high1)

    const updated = await svc.updateTask(db, USER, { id: target, related: [high1, low2, high2, target] })
    // Its own id drops out, and the link it kept keeps its place.
    expect(updated.related).toEqual([high1, low2, high2])
    expect((await svc.getTask(db, USER, low1))!.related).toEqual([])
    expect((await svc.getTask(db, USER, high2))!.related).toEqual([target])
    expect(await rowOf(high1)).toBe(kept)

    expect((await svc.updateTask(db, USER, { id: target, related: [] })).related).toEqual([])
    expect(await pairs()).toHaveLength(0)
  })

  it('refuses a task that is unknown or not yours, and writes nothing', async () => {
    const [a, b, target] = await Promise.all(['A', 'B', 'Target'].map(newTask))
    const theirs = await svc.createTask(db, 'user_other', { title: 'Theirs', projectId: null })
    await svc.addRelation(db, USER, { taskId: target.id, relatedId: a.id })

    await expect(
      svc.updateTask(db, USER, { id: target.id, title: 'Renamed', related: [b.id, 'task_nope'] }),
    ).rejects.toThrow(/not found: task_nope/)
    await expect(svc.updateTask(db, USER, { id: target.id, related: [theirs.id] })).rejects.toThrow(/not found/)
    expect(await svc.getTask(db, USER, target.id)).toMatchObject({ title: 'Target', related: [a.id] })
  })

  it("relates 50 tasks in one update under D1's parameter cap", async () => {
    const target = await newTask('Target')
    const many: string[] = []
    for (let i = 0; i < 50; i++) many.push((await newTask(`Task ${i}`)).id)

    widestQuery = 0
    const updated = await svc.updateTask(db, USER, { id: target.id, related: many })
    expect(updated.related).toEqual(many)
    expect((await svc.getTask(db, USER, many[49]!))!.related).toEqual([target.id])
    expect(widestQuery).toBeLessThanOrEqual(100)
  })

  it('works through bulk_update_tasks, row by row', async () => {
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(newTask))
    const res = await svc.bulkUpdateTasks(db, USER, {
      tasks: [
        { id: a.id, related: [b.id] },
        { id: c.id, related: [a.id, 'task_nope'] },
        { id: c.id, related: [a.id] },
      ],
    })

    expect(res.errors.map((e) => e.index)).toEqual([1])
    expect((await svc.getTask(db, USER, a.id))!.related).toEqual([b.id, c.id])
  })
})

describe('listing', () => {
  // The web app loads every task in one call. Binding each id into the
  // enrichment lookups made D1 refuse the whole list past 50 tasks.
  it("stays under D1's bound-parameter cap with many tasks", async () => {
    const blocker = await newTask('Blocker')
    const waiting = await newTask('Waiting')
    const parent = await newTask('Parent')
    const tagged = await svc.createTask(db, USER, {
      title: 'Tagged',
      projectId: null,
      tags: ['errand'],
      subtasks: ['Step'],
    })
    for (let i = 0; i < 116; i++) await newTask(`Filler ${i}`)
    await svc.addDependency(db, USER, { taskId: waiting.id, blockedById: blocker.id })
    await svc.createTask(db, USER, { title: 'Child', projectId: null, parentId: parent.id })
    await relate(tagged.id, parent.id)

    widestQuery = 0
    const listed = await svc.listTasks(db, USER)
    const byId = new Map(listed.map((t) => [t.id, t] as const))

    expect(listed).toHaveLength(121)
    expect(widestQuery).toBeLessThanOrEqual(100)
    expect(byId.get(waiting.id)).toMatchObject({ blockedBy: [blocker.id], blocked: true })
    expect(byId.get(blocker.id)!.blocks).toEqual([waiting.id])
    expect(byId.get(parent.id)).toMatchObject({ childTotal: 1, childDone: 0, related: [tagged.id] })
    expect(tagged.tagIds).toHaveLength(1)
    expect(byId.get(tagged.id)).toMatchObject({
      tagIds: tagged.tagIds,
      subtaskTotal: 1,
      subtaskDone: 0,
      related: [parent.id],
    })
    // The user-wide lookups fold in exactly what the per-id ones do.
    for (const t of [blocker, waiting, parent, tagged]) {
      expect(byId.get(t.id)).toEqual(await svc.getTask(db, USER, t.id))
    }
  })
})

describe('D1 limits', () => {
  it('keeps tag filters, renames and cascades under the cap too', async () => {
    // A 3-level tree of 111 tasks (10 children with 10 sub-tasks each), so every
    // cascade over it carries more ids than D1 binds, plus 10 loose tasks.
    const work = await createProject(db, USER, { name: 'Work' })
    const parent = await newTask('Parent')
    for (let i = 0; i < 10; i++) {
      const child = await svc.createTask(db, USER, {
        title: `Child ${i}`,
        projectId: null,
        parentId: parent.id,
        tags: ['bulk'],
      })
      for (let j = 0; j < 10; j++) {
        await svc.createTask(db, USER, { title: `Sub ${i}.${j}`, projectId: null, parentId: child.id, tags: ['bulk'] })
      }
      await svc.createTask(db, USER, { title: `Loose ${i}`, projectId: null, tags: ['bulk'] })
    }
    const all = await svc.listTasks(db, USER)
    await svc.listTasks(db, USER, { tags: ['bulk'] })
    await renameTag(db, USER, 'bulk', 'many')
    await svc.updateTask(db, USER, { id: parent.id, projectId: work.id })
    const moved = await svc.listTasks(db, USER, { projectId: work.id })
    const completed = await svc.completeOpenChildren(db, USER, parent.id)
    await svc.deleteTask(db, USER, parent.id, { deleteChildren: true })

    expect(all).toHaveLength(121)
    expect(moved).toHaveLength(111)
    expect(completed).toBe(110)
    expect((await svc.listTasks(db, USER)).length).toBe(10)
    expect(widestQuery).toBeLessThanOrEqual(100)
  })

  it('splits a long checklist and tag set across statements', async () => {
    const tags = Array.from({ length: 40 }, (_, i) => `tag${i}`)
    const t = await svc.createTask(db, USER, {
      title: 'Big one',
      projectId: null,
      tags,
      subtasks: Array.from({ length: 50 }, (_, i) => `Step ${i}`),
    })
    await svc.updateTask(db, USER, { id: t.id, tags: [...tags, 'one-more'] })

    const saved = await svc.getTask(db, USER, t.id)
    expect(saved!.subtaskTotal).toBe(50)
    expect(saved!.tagIds).toHaveLength(41)
    expect((await svc.listSubtasks(db, USER, t.id)).map((s) => s.title).slice(0, 2)).toEqual(['Step 0', 'Step 1'])
    expect(widestQuery).toBeLessThanOrEqual(100)
  })
})

describe('delete', () => {
  // Rows hanging off a task: its tags, checklist, a link (inserted directly, so
  // no metadata fetch), and a dependency edge.
  async function taskWithExtras(title: string, parentId?: string) {
    const t = await svc.createTask(db, USER, { title, projectId: null, parentId, tags: ['x'], subtasks: ['step'] })
    await db.insert(schema.taskLinks).values({
      id: `link_${t.id}`,
      taskId: t.id,
      userId: USER,
      url: `https://example.com/${t.id}`,
      title: 'Example',
      position: 0,
      createdAt: new Date(),
    })
    const blocker = await newTask(`${title} blocker`)
    await svc.addDependency(db, USER, { taskId: t.id, blockedById: blocker.id })
    return t
  }

  async function leftovers(ids: string[]) {
    const [tags, subs, links, deps] = await Promise.all([
      db.select().from(schema.taskTags).where(inArray(schema.taskTags.taskId, ids)),
      db.select().from(schema.subtasks).where(inArray(schema.subtasks.taskId, ids)),
      db.select().from(schema.taskLinks).where(inArray(schema.taskLinks.taskId, ids)),
      db.select().from(schema.taskDependencies).where(inArray(schema.taskDependencies.taskId, ids)),
    ])
    return tags.length + subs.length + links.length + deps.length
  }

  it("clears the task's tags, checklist, links and edges, and orphans its children", async () => {
    const parent = await taskWithExtras('Parent')
    const child = await taskWithExtras('Child', parent.id)
    const grandchild = await taskWithExtras('Grandchild', child.id)

    await svc.deleteTask(db, USER, parent.id)
    expect(await svc.getTask(db, USER, parent.id)).toBeNull()
    expect(await leftovers([parent.id])).toBe(0)
    // The child survives with everything it had, now top-level, and keeps its
    // own sub-task.
    const orphan = await svc.getTask(db, USER, child.id)
    expect(orphan!.parentId).toBeNull()
    expect(await leftovers([child.id])).toBe(4)
    expect((await svc.getTask(db, USER, grandchild.id))!.parentId).toBe(child.id)
  })

  it('cascades to the whole sub-tree when asked', async () => {
    const parent = await taskWithExtras('Parent')
    const a = await taskWithExtras('A', parent.id)
    const b = await taskWithExtras('B', parent.id)
    const a1 = await taskWithExtras('A1', a.id)

    const res = await svc.deleteTask(db, USER, parent.id, { deleteChildren: true })
    expect(res.deletedChildren).toBe(3)
    expect(await leftovers([parent.id, a.id, b.id, a1.id])).toBe(0)
    // Only the four blockers are left.
    expect((await svc.listTasks(db, USER)).map((t) => t.title).sort()).toEqual([
      'A blocker',
      'A1 blocker',
      'B blocker',
      'Parent blocker',
    ])
  })
})

describe('nested sub-tasks', () => {
  // A › B › C, placed in `projectId` through A.
  async function chain(projectId: string | null = null) {
    const a = await svc.createTask(db, USER, { title: 'A', projectId })
    const b = await svc.createTask(db, USER, { title: 'B', projectId: null, parentId: a.id })
    const c = await svc.createTask(db, USER, { title: 'C', projectId: null, parentId: b.id })
    return { a, b, c }
  }

  const projectOf = async (id: string) => (await svc.getTask(db, USER, id))!.projectId
  const ctx = () => ({ db, userId: USER, d1: undefined as never })

  it("nests to any depth, every level in the top-level task's project", async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const { a, b, c } = await chain(work.id)
    const d = await svc.createTask(db, USER, { title: 'D', projectId: null, parentId: c.id })

    expect([b.parentId, c.parentId, d.parentId]).toEqual([a.id, b.id, c.id])
    expect([b.projectId, c.projectId, d.projectId]).toEqual([work.id, work.id, work.id])
    expect(await svc.getTask(db, USER, b.id)).toMatchObject({ childTotal: 1, childDone: 0 })
  })

  it('refuses to nest a task under itself or anything in its sub-tree', async () => {
    const { a, b, c } = await chain()

    await expect(svc.setParent(db, USER, { id: a.id, parentId: a.id })).rejects.toThrow('its own sub-task')
    await expect(svc.setParent(db, USER, { id: a.id, parentId: c.id })).rejects.toThrow('its own sub-tasks')
    await expect(svc.setParent(db, USER, { id: b.id, parentId: c.id })).rejects.toThrow('its own sub-tasks')
    expect((await svc.getTask(db, USER, a.id))!.parentId).toBeNull()
    expect((await svc.getTask(db, USER, b.id))!.parentId).toBe(a.id)
  })

  it("carries a re-parented task's sub-tree into the new parent's project", async () => {
    const home = await createProject(db, USER, { name: 'Home' })
    const work = await createProject(db, USER, { name: 'Work' })
    const { a, b, c } = await chain(home.id)
    const other = await svc.createTask(db, USER, { title: 'Other', projectId: work.id })

    const moved = await svc.setParent(db, USER, { id: b.id, parentId: other.id })
    expect(moved).toMatchObject({ parentId: other.id, projectId: work.id, childTotal: 1 })
    expect(await projectOf(c.id)).toBe(work.id)
    expect(await projectOf(a.id)).toBe(home.id)

    // Detached, it stays where it is, sub-tree and all.
    const detached = await svc.setParent(db, USER, { id: b.id, parentId: null })
    expect(detached).toMatchObject({ parentId: null, projectId: work.id })
    expect((await svc.getTask(db, USER, c.id))!.parentId).toBe(b.id)
  })

  it('moves every level when the top-level task changes project', async () => {
    const home = await createProject(db, USER, { name: 'Home' })
    const work = await createProject(db, USER, { name: 'Work' })
    const { a, b, c } = await chain(home.id)

    await svc.updateTask(db, USER, { id: a.id, projectId: work.id })
    expect([await projectOf(b.id), await projectOf(c.id)]).toEqual([work.id, work.id])
  })

  it("won't move a deep sub-task to another project on its own", async () => {
    const home = await createProject(db, USER, { name: 'Home' })
    const work = await createProject(db, USER, { name: 'Work' })
    const { c } = await chain(home.id)

    await expect(svc.updateTask(db, USER, { id: c.id, projectId: work.id })).rejects.toThrow(
      'follows its top-level task',
    )
    // Re-setting the project it already has is a no-op, and fine.
    await svc.updateTask(db, USER, { id: c.id, projectId: home.id, title: 'C again' })
    expect(await svc.getTask(db, USER, c.id)).toMatchObject({ projectId: home.id, title: 'C again' })
  })

  it('completes open sub-tasks at every depth when asked', async () => {
    const { a, b, c } = await chain()
    const complete = TOOLS_BY_NAME.get('complete_task')!

    const res = (await complete.handler(ctx(), { id: a.id, completeChildren: true })) as Task & {
      childrenCompleted: number
      warning?: string
    }
    expect(res.childrenCompleted).toBe(2)
    expect(res.warning).toBeUndefined()
    expect((await svc.getTask(db, USER, b.id))!.status).toBe('done')
    expect((await svc.getTask(db, USER, c.id))!.status).toBe('done')
  })

  it('warns about an open grandchild under a finished child', async () => {
    const { a, b } = await chain()
    await svc.setStatus(db, USER, b.id, 'done')
    const complete = TOOLS_BY_NAME.get('complete_task')!

    const res = (await complete.handler(ctx(), { id: a.id })) as Task & { warning?: string }
    expect(res.completed).toBe(true)
    expect(res.warning).toContain('1 open sub-task(s) remain')
  })
})

// Rescheduling everything overdue goes out as one bulk update, and the client
// writes the rows it returns straight back into its list.
describe('getTasks', () => {
  it('returns the asked-for tasks, enriched and in agenda order', async () => {
    const later = await svc.createTask(db, USER, { title: 'Later', projectId: null, dueDate: '2026-09-25' })
    const sooner = await svc.createTask(db, USER, { title: 'Sooner', projectId: null, dueDate: '2026-09-21' })
    const other = await newTask('Not asked for')

    const rows = await svc.getTasks(db, USER, [later.id, sooner.id])
    expect(rows.map((t) => t.title)).toEqual(['Sooner', 'Later'])
    expect(rows.every((t) => Array.isArray(t.blockedBy))).toBe(true)
    expect(rows.some((t) => t.id === other.id)).toBe(false)
  })

  it("is empty for no ids, and skips another user's tasks", async () => {
    const mine = await newTask('Mine')
    expect(await svc.getTasks(db, USER, [])).toEqual([])
    expect(await svc.getTasks(db, 'someone_else', [mine.id])).toEqual([])
  })
})

describe('what a write can say', () => {
  it('refuses a title of nothing but spaces, and trims the rest', async () => {
    await expect(svc.createTask(db, USER, { title: '   ', projectId: null })).rejects.toThrow()
    expect((await svc.createTask(db, USER, { title: '  Ship  ', projectId: null })).title).toBe('Ship')
    const t = await newTask('Ship')
    await expect(svc.updateTask(db, USER, { id: t.id, title: '  ' })).rejects.toThrow()
  })

  it('refuses a day the calendar does not have', async () => {
    await expect(svc.createTask(db, USER, { title: 'x', projectId: null, dueDate: '2026-02-31' })).rejects.toThrow()
    await expect(svc.createTask(db, USER, { title: 'x', projectId: null, dueWeek: '2026-13-01' })).rejects.toThrow()
    const ok = await svc.createTask(db, USER, { title: 'x', projectId: null, dueDate: '2028-02-29' })
    expect(ok.dueDate).toBe('2028-02-29')
  })

  it('stops a checklist at the cap, with a reason', async () => {
    const t = await newTask('Long list')
    const rows = Array.from({ length: TASK_LIST_MAX }, (_, i) => ({
      id: `sub_${i}`,
      taskId: t.id,
      userId: USER,
      title: `Item ${i}`,
      completed: false,
      position: i,
      createdAt: new Date(),
    }))
    for (let i = 0; i < rows.length; i += 10) await db.insert(schema.subtasks).values(rows.slice(i, i + 10))
    await expect(svc.addSubtask(db, USER, { taskId: t.id, title: 'One more' })).rejects.toThrow(/up to 200/)
  })

  it('takes an absolute reminder with or without seconds, and refuses one that is no time at all', async () => {
    // Zod 4.5+ wants seconds once a time has a Z or an offset. Times stored before that still have to save.
    for (const at of ['2026-07-03T07:00:00+08:00', '2026-07-03T07:00+08:00', '2026-07-03T07:00Z', '2026-07-03T07:00']) {
      const t = await svc.createTask(db, USER, { title: 'x', projectId: null, reminders: [{ type: 'absolute', at }] })
      expect(t.reminders).toEqual([{ type: 'absolute', at }])
    }
    await expect(
      svc.createTask(db, USER, { title: 'x', projectId: null, reminders: [{ type: 'absolute', at: 'tomorrow' }] }),
    ).rejects.toThrow()
  })
})

describe('a create sent again', () => {
  const OTHER = 'user_other'
  // What a task with this id left behind: its row, its tag links, its checklist.
  const rowsOf = async (id: string) => ({
    tasks: await db.select().from(schema.tasks).where(eq(schema.tasks.id, id)),
    links: await db.select().from(schema.taskTags).where(eq(schema.taskTags.taskId, id)),
    checklist: await db.select().from(schema.subtasks).where(eq(schema.subtasks.taskId, id)),
  })

  it('lands once and answers with the task it made', async () => {
    const input = { title: 'Buy milk', projectId: null, tags: ['errand'], subtasks: ['Oat', 'Soy'] }
    const first = await svc.createTask(db, USER, input, { id: 'task_retry' })
    const again = await svc.createTask(db, USER, input, { id: 'task_retry' })

    expect(again).toEqual(await svc.getTask(db, USER, 'task_retry'))
    expect(again.id).toBe(first.id)
    expect(again.tagIds).toEqual(first.tagIds)
    expect(again.position).toBe(first.position)
    expect(again.subtaskTotal).toBe(2)
    const rows = await rowsOf('task_retry')
    expect(rows.tasks).toHaveLength(1)
    expect(rows.links).toHaveLength(1)
    expect(rows.checklist).toHaveLength(2)
    expect(await db.select().from(schema.tags)).toHaveLength(1)
  })

  it("doesn't apply a different input sent with the same id", async () => {
    await svc.createTask(db, USER, { title: 'First', projectId: null }, { id: 'task_retry' })
    const again = await svc.createTask(
      db,
      USER,
      { title: 'Second', projectId: null, priority: 'high', subtasks: ['x'] },
      { id: 'task_retry' },
    )

    expect(again.title).toBe('First')
    expect(again.priority).toBe('none')
    expect(again.subtaskTotal).toBe(0)
  })

  it("refuses an id that's someone else's task", async () => {
    await svc.createTask(db, USER, { title: 'Mine', projectId: null }, { id: 'task_retry' })

    await expect(
      svc.createTask(db, OTHER, { title: 'Theirs', projectId: null }, { id: 'task_retry' }),
    ).rejects.toThrow('Task id already in use: task_retry')
    expect((await rowsOf('task_retry')).tasks.map((r) => [r.userId, r.title])).toEqual([[USER, 'Mine']])
  })

  it('lands once when two sends of it overlap', async () => {
    const send = () => svc.createTask(db, USER, { title: 'Twice', projectId: null }, { id: 'task_race' })
    const [a, b] = await Promise.all([send(), send()])

    expect([a.id, b.id]).toEqual(['task_race', 'task_race'])
    expect((await rowsOf('task_race')).tasks).toHaveLength(1)
  })
})

describe('reorder', () => {
  it('sets the whole order in one statement and leaves updated_at alone', async () => {
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(newTask))
    const theirs = await svc.createTask(db, 'user_other', { title: 'Theirs', projectId: null })
    await db.update(schema.tasks).set({ updatedAt: new Date('2026-01-01T00:00:00Z') })
    const update = vi.spyOn(db, 'update')
    // More ids than D1 binds in one statement, most of them not tasks at all.
    const unknown = Array.from({ length: 150 }, (_, i) => `task_none_${i}`)

    await svc.reorderTasks(db, USER, [...unknown, c.id, a.id, b.id, theirs.id])

    expect(update).toHaveBeenCalledTimes(1)
    const mine = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.userId, USER))
      .orderBy(schema.tasks.position)
    expect(mine.map((t) => t.title)).toEqual(['C', 'A', 'B'])
    // Position isn't in the changes feed, so a reorder doesn't move updated_at.
    expect(mine.every((t) => t.updatedAt.toISOString() === '2026-01-01T00:00:00.000Z')).toBe(true)
    const [other] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, theirs.id))
    expect(other.position).toBe(theirs.position)
    expect(widestQuery).toBeLessThanOrEqual(100)
  })
})
