// Driving the Focus timer from outside the app (MCP, REST): reading the live
// session, starting a countdown, a stopwatch or a break, and the commands,
// each the same start and command a tap sends.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import { user } from '@/db/schema'
import { TOOLS_BY_NAME } from '../mcp/tools'
import { getLiveFocus, queryFocusSessions, runFocusAction, startFocusNow } from './focus'
import { getScratchpad, setScratchpad } from './scratchpad'
import * as tasks from './tasks'
import { freshDb } from './test-db'

const USER = 'user_test'
const OTHER = 'user_other'
const T0 = Date.UTC(2026, 10, 18, 9, 0, 0)
const min = (n: number) => T0 + n * 60_000

let db: DB
beforeEach(async () => {
  db = freshDb()
  for (const id of [USER, OTHER]) {
    await db.insert(user).values({ id, name: id, email: `${id}@example.com`, createdAt: new Date(T0), updatedAt: new Date(T0) })
  }
})

describe('the live session', () => {
  it('is null until one starts, and only in its own account', async () => {
    expect(await getLiveFocus(db, USER, T0)).toEqual({ session: null })
    await startFocusNow(db, USER, {}, T0)
    expect((await getLiveFocus(db, USER, min(10))).session).toMatchObject({
      kind: 'focus',
      mode: 'timer',
      plannedSeconds: 1500,
      focusedSeconds: 600,
      remainingSeconds: 900,
      overtimeSeconds: 0,
      endsAt: min(25),
    })
    expect(await getLiveFocus(db, OTHER, min(10))).toEqual({ session: null })
  })

  it('reads a countdown past its end as overtime', async () => {
    await startFocusNow(db, USER, { minutes: 10 }, T0)
    expect((await getLiveFocus(db, USER, min(12))).session).toMatchObject({ remainingSeconds: 0, overtimeSeconds: 120 })
  })

  it('counts a break whose time is up as over', async () => {
    await startFocusNow(db, USER, { kind: 'break' }, T0)
    expect((await getLiveFocus(db, USER, min(4))).session).toMatchObject({ kind: 'break', label: 'Break', remainingSeconds: 60 })
    expect(await getLiveFocus(db, USER, min(6))).toEqual({ session: null })
  })
})

describe('starting', () => {
  it('starts a stopwatch on a task, which moves to in progress', async () => {
    const task = await tasks.createTask(db, USER, { title: 'Write the report', projectId: null })
    const { session, tasks: started } = await startFocusNow(db, USER, { mode: 'stopwatch', taskIds: [task.id] }, T0)
    expect(session).toMatchObject({ mode: 'stopwatch', plannedSeconds: null, remainingSeconds: null, endsAt: null })
    expect(session.tasks).toEqual([{ id: task.id, title: 'Write the report' }])
    expect(started[0]).toMatchObject({ id: task.id, status: 'in_progress' })
    expect((await getLiveFocus(db, USER, min(90))).session).toMatchObject({ focusedSeconds: 5400 })
  })

  it('ends whatever was running, which takes the scratchpad', async () => {
    const first = await startFocusNow(db, USER, { label: 'Reading' }, T0)
    await setScratchpad(db, USER, { text: 'chapter 3' }, min(5))
    const { ended } = await startFocusNow(db, USER, { label: 'Writing' }, min(10))
    expect(ended).toMatchObject([{ id: first.session.id, status: 'stopped', focusedSeconds: 600 }])
    expect(ended[0].notes).toContain('chapter 3')
    expect((await getScratchpad(db, USER)).text).toBe('')
  })

  it('turns down a stopwatch break and a stopwatch with a length', async () => {
    await expect(startFocusNow(db, USER, { kind: 'break', mode: 'stopwatch' }, T0)).rejects.toThrow(/always a countdown/)
    await expect(startFocusNow(db, USER, { mode: 'stopwatch', minutes: 10 }, T0)).rejects.toThrow(/no length/)
  })
})

describe('commands', () => {
  it('pause, resume and stop the running session, which lands in the history', async () => {
    await startFocusNow(db, USER, { label: 'Deep work' }, T0)
    expect((await runFocusAction(db, USER, { action: 'pause' }, min(5))).session).toMatchObject({ status: 'paused', focusedSeconds: 300 })
    expect((await runFocusAction(db, USER, { action: 'resume' }, min(8))).session).toMatchObject({ status: 'running', endsAt: min(28) })
    const { session } = await runFocusAction(db, USER, { action: 'stop' }, min(18))
    expect(session).toMatchObject({ status: 'stopped', focusedSeconds: 900 })
    expect(await getLiveFocus(db, USER, min(19))).toEqual({ session: null })
    const history = await queryFocusSessions(db, USER, {}, min(19))
    expect(history.sessions.map((s) => s.id)).toEqual([session.id])
  })

  it('extends a break, and only a break', async () => {
    await startFocusNow(db, USER, {}, T0)
    await expect(runFocusAction(db, USER, { action: 'extend' }, min(1))).rejects.toThrow(/Only a break/)
    await startFocusNow(db, USER, { kind: 'break' }, min(2))
    expect((await runFocusAction(db, USER, { action: 'extend' }, min(3))).session).toMatchObject({ plannedSeconds: 600 })
  })

  it('says so when nothing is running, or the session is not there', async () => {
    await expect(runFocusAction(db, USER, { action: 'pause' }, T0)).rejects.toThrow(/No focus session/)
    await expect(runFocusAction(db, USER, { action: 'pause', id: 'focus_nope' }, T0)).rejects.toThrow(/not found/)
    // Someone else's session is not there either.
    const theirs = await startFocusNow(db, OTHER, {}, T0)
    await expect(runFocusAction(db, USER, { action: 'stop', id: theirs.session.id }, min(1))).rejects.toThrow(/not found/)
  })
})

describe('through the MCP tools', () => {
  const call = (name: string, args: unknown) => TOOLS_BY_NAME.get(name)!.handler({ db, userId: USER, d1: undefined as never }, args)

  it('updates and deletes a session, and the scratchpad', async () => {
    const { session } = await startFocusNow(db, USER, { label: 'Draft' }, T0)
    await runFocusAction(db, USER, { action: 'stop' }, min(10))
    expect(await call('update_focus_session', { id: session.id, notes: 'went well' })).toMatchObject({
      session: { id: session.id, notes: 'went well' },
    })
    await expect(call('update_focus_session', { id: 'focus_nope', notes: 'x' })).rejects.toThrow(/not found/)
    expect(await call('delete_focus_session', { id: session.id })).toEqual({ id: session.id, deleted: true })
    await expect(call('delete_focus_session', { id: session.id })).rejects.toThrow(/not found/)

    await call('update_scratchpad', { text: 'one' })
    await call('update_scratchpad', { append: 'two' })
    expect(await call('get_scratchpad', {})).toMatchObject({ text: 'one\ntwo' })
    await expect(call('update_scratchpad', { text: 'a', append: 'b' })).rejects.toThrow(/either/)
  })

  it('starts and reads a session', async () => {
    const started = (await call('start_focus', { mode: 'stopwatch', label: 'Inbox zero' })) as Awaited<ReturnType<typeof startFocusNow>>
    expect(started.session).toMatchObject({ mode: 'stopwatch', label: 'Inbox zero' })
    expect(await call('get_focus', {})).toMatchObject({ session: { id: started.session.id } })
    expect(await call('focus_action', { action: 'stop' })).toMatchObject({ session: { status: 'completed' } })
  })
})
