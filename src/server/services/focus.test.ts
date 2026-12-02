// Service tests for Focus sessions: the lifecycle a tap drives (start, pause,
// resume, end) and the rules that keep two devices from clashing, run against
// a real in-memory SQLite built from the shipped migrations.
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { SCRATCHPAD_MAX } from '@/lib/constants'
import { endsAt, focusName, pomodorosToday } from '@/lib/focus'
import type { FocusCommandType } from '@/lib/focus'
import { freshDb } from './test-db'
import { TOOLS_BY_NAME } from '../mcp/tools'
import * as focus from './focus'
import { createProject } from './projects'
import { getScratchpad, getTodoPad, setScratchpad, setTodoPad } from './scratchpad'
import { getTimer, putTimer } from './timers'
import { setTimezone } from './settings'
import * as tasks from './tasks'

// The push itself is Web Push over fetch; what matters here is who gets what.
const pushToAll = vi.hoisted(() => vi.fn(async () => 1))
vi.mock('./push', () => ({ pushToAll }))

// Runs once, right after a session's end or a focus session's start reads the
// saved scratchpad (and a start, the Todo pad) and before it writes: another
// device's write landing in between.
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>) }))
vi.mock('./scratchpad', async (importOriginal) => {
  const real = await importOriginal<typeof import('./scratchpad')>()
  return {
    ...real,
    async getScratchpad(...args: Parameters<typeof real.getScratchpad>) {
      const pad = await real.getScratchpad(...args)
      const run = meanwhile.run
      meanwhile.run = null
      await run?.()
      return pad
    },
  }
})

const USER = 'user_test'
const OTHER = 'user_other'
const T0 = Date.UTC(2026, 8, 22, 9, 0, 0)
const min = (n: number) => T0 + n * 60_000

let widestQuery = 0
let db: DB
beforeEach(async () => {
  db = freshDb((params) => {
    widestQuery = Math.max(widestQuery, params.length)
  })
  widestQuery = 0
  // focus_sessions.user_id references the user table.
  for (const id of [USER, OTHER]) {
    await db.insert(schema.user).values({
      id,
      name: id,
      email: `${id}@example.com`,
      createdAt: new Date(T0),
      updatedAt: new Date(T0),
    })
  }
})

let seq = 0
function start(fields: Partial<focus.FocusStartInput> = {}, now = T0, userId = USER) {
  return focus.startFocusSession(
    db,
    userId,
    {
      id: `focus_${++seq}`,
      kind: 'focus',
      mode: 'timer',
      plannedSeconds: 25 * 60,
      taskIds: [],
      label: 'Deep work',
      startedAt: now,
      ...fields,
    },
    now,
  )
}

const command = (id: string, type: FocusCommandType, at: number, userId = USER) =>
  focus.runFocusCommand(db, userId, { id, type, at }, at)

async function rowOf(id: string) {
  const [row] = await db.select().from(schema.focusSessions).where(eq(schema.focusSessions.id, id))
  return row
}

describe('start', () => {
  it('starts a countdown the cron can close, and starts its open task', async () => {
    const task = await tasks.createTask(db, USER, { title: 'Write the report', projectId: null })
    const { session, tasks: started } = await start({ taskIds: [task.id], label: 'ignored' })

    expect(session).toMatchObject({ status: 'running', label: '', tasks: [{ id: task.id, title: 'Write the report' }] })
    expect(started.map((t) => t.status)).toEqual(['in_progress'])
    expect((await rowOf(session.id)).endsAt!.getTime()).toBe(min(25))
    // The echo is exactly the row the client wrote optimistically.
    expect(focus.toFocusSession(await rowOf(session.id))).toEqual(session)
  })

  it('leaves a task that was already started, done or cancelled as it is', async () => {
    for (const status of ['in_progress', 'done', 'cancelled'] as const) {
      const task = await tasks.createTask(db, USER, { title: status, projectId: null })
      await tasks.setStatus(db, USER, task.id, status)
      const { tasks: after } = await start({ taskIds: [task.id] })
      expect(after.map((t) => t.status)).toEqual([status])
    }
  })

  it('starts on several tasks in the order picked, once each, and starts the open ones', async () => {
    const draft = await tasks.createTask(db, USER, { title: 'Draft', projectId: null })
    const done = await tasks.createTask(db, USER, { title: 'Already done', projectId: null })
    await tasks.setStatus(db, USER, done.id, 'done')
    const { session, tasks: after } = await start({ taskIds: [done.id, draft.id, done.id] })

    expect(session.tasks).toEqual([
      { id: done.id, title: 'Already done' },
      { id: draft.id, title: 'Draft' },
    ])
    expect(new Map(after.map((t) => [t.id, t.status]))).toEqual(
      new Map([
        [draft.id, 'in_progress'],
        [done.id, 'done'],
      ]),
    )
    expect(focus.toFocusSession(await rowOf(session.id))).toEqual(session)
  })

  it("leaves out another user's task, and keeps the typed label when none is left", async () => {
    const theirs = await tasks.createTask(db, OTHER, { title: 'Not yours', projectId: null })
    const mine = await tasks.createTask(db, USER, { title: 'Mine', projectId: null })
    const { session, tasks: started } = await start({ taskIds: [theirs.id], label: '  Reading  ' })

    expect(session).toMatchObject({ tasks: [], label: 'Reading' })
    expect(started).toEqual([])
    expect((await tasks.getTask(db, OTHER, theirs.id))!.status).toBe('open')

    const both = await start({ taskIds: [theirs.id, mine.id], label: 'ignored' })
    expect(both.session).toMatchObject({ tasks: [{ id: mine.id, title: 'Mine' }], label: '' })
  })

  it('turns down more tasks than a session holds', async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `task_${i}`)
    await expect(start({ taskIds: ids })).rejects.toThrow()
  })

  it('ends the live session with its time so far', async () => {
    const first = await start()
    await command(first.session.id, 'pause', min(4))
    const { ended, removed } = await start({ kind: 'break', label: 'Short break', plannedSeconds: 300 }, min(10))

    expect(ended).toEqual([expect.objectContaining({ id: first.session.id, status: 'stopped', focusedSeconds: 240 })])
    expect(removed).toEqual([])
    expect(await rowOf(first.session.id)).toMatchObject({ status: 'stopped', focusedSeconds: 240, endsAt: null })
  })

  it('ends one in overtime where the next one starts, overtime and all', async () => {
    const first = await start()
    const { ended } = await start({ kind: 'break', label: 'Short break', plannedSeconds: 300 }, min(40))
    expect(ended[0]).toMatchObject({
      id: first.session.id,
      status: 'completed',
      endedAt: min(40),
      focusedSeconds: 40 * 60,
    })
  })

  it('clears the break rows, the live one included', async () => {
    await start()
    const brk = await start({ kind: 'break', label: 'Short break', plannedSeconds: 300 }, min(25))
    const { ended, removed } = await start({ mode: 'stopwatch', plannedSeconds: null }, min(27))

    // A break isn't history, so it goes rather than ending.
    expect(ended).toEqual([])
    expect(removed).toEqual([brk.session.id])
    expect(await rowOf(brk.session.id)).toBeUndefined()
    expect((await focus.listFocusSessions(db, USER)).map((s) => [s.kind, s.status])).toEqual([
      ['focus', 'running'],
      ['focus', 'completed'],
    ])
  })

  it('lands once when the same start is sent twice', async () => {
    const task = await tasks.createTask(db, USER, { title: 'Retry me', projectId: null })
    const input = { id: 'focus_retry', taskIds: [task.id] }
    const first = await start(input)
    const again = await start(input, min(1))

    expect(again.session).toEqual(first.session)
    expect(again.ended).toEqual([])
    expect(again.tasks.map((t) => t.status)).toEqual(['in_progress'])
    expect(await focus.listFocusSessions(db, USER)).toHaveLength(1)
  })

  it('holds one live session per user in the database itself', async () => {
    const { session } = await start()
    // Someone else's live session doesn't count against this one.
    await start({}, T0, OTHER)
    const row = { ...(await rowOf(session.id))!, id: 'focus_dupe' }
    await expect(db.insert(schema.focusSessions).values(row)).rejects.toThrow(/UNIQUE/)
  })

  it('keeps a far-future start to the server clock', async () => {
    const { session } = await focus.startFocusSession(
      db,
      USER,
      {
        id: 'focus_future',
        kind: 'focus',
        mode: 'timer',
        plannedSeconds: 1500,
        taskIds: [],
        label: '',
        startedAt: T0 + 365 * 86_400_000,
      },
      T0,
    )
    expect(session.startedAt).toBe(T0 + 5 * 60_000)
  })

  it('turns down a break that counts up, and a countdown with no length', async () => {
    await expect(start({ kind: 'break', mode: 'stopwatch', plannedSeconds: null })).rejects.toThrow(/countdown/)
    await expect(start({ plannedSeconds: null })).rejects.toThrow(/plannedSeconds/)
  })
})

describe('commands', () => {
  it('pauses, resumes and ends where each was tapped', async () => {
    const { session } = await start()
    expect(await command(session.id, 'pause', min(5))).toMatchObject({ status: 'paused', pausedAt: min(5) })
    const resumed = await command(session.id, 'resume', min(8))
    expect(resumed).toMatchObject({ status: 'running', pausedSeconds: 180 })
    expect((await rowOf(session.id)).endsAt!.getTime()).toBe(endsAt(resumed!))

    const ended = await command(session.id, 'end', min(10))
    expect(ended).toMatchObject({ status: 'stopped', endedAt: min(10), focusedSeconds: 7 * 60 })
    expect((await rowOf(session.id)).endsAt).toBeNull()
  })

  it('treats a second end as a no-op, so two devices can both stop it', async () => {
    const { session } = await start()
    const first = await command(session.id, 'end', min(10))
    const second = await command(session.id, 'end', min(12))
    expect(second).toEqual(first)
    expect((await rowOf(session.id)).endedAt!.getTime()).toBe(min(10))
  })

  it('keeps a countdown going past its end until a tap, and counts the overtime', async () => {
    const { session } = await start()
    expect(await command(session.id, 'pause', min(40))).toMatchObject({ status: 'paused', pausedAt: min(40) })
    expect(await command(session.id, 'resume', min(45))).toMatchObject({ status: 'running', pausedSeconds: 300 })
    // Its end came and went, so there's no "Time's up" left to send.
    expect((await rowOf(session.id)).endsAt).toBeNull()
    expect(await command(session.id, 'end', min(50))).toMatchObject({
      status: 'completed',
      endedAt: min(50),
      focusedSeconds: 45 * 60,
    })
  })

  it('gives a break five more minutes, and the cron closes it at the new end', async () => {
    const { session } = await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' })
    expect(await command(session.id, 'extend', min(2))).toMatchObject({ status: 'running', plannedSeconds: 600 })
    expect(await rowOf(session.id)).toMatchObject({ plannedSeconds: 600, endsAt: new Date(min(10)) })
    expect(await focus.takeDueSessions(db, min(6))).toEqual([])
    const due = await focus.takeDueSessions(db, min(11))
    expect(due.map((r) => focus.toFocusSession(r))).toEqual([
      expect.objectContaining({ id: session.id, status: 'completed', endedAt: min(10), focusedSeconds: 600 }),
    ])
  })

  it("leaves a focus countdown's length alone, and a break that's already over", async () => {
    const work = await start()
    expect(await command(work.session.id, 'extend', min(2))).toEqual(work.session)
    const rest = await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' }, min(30))
    expect(await command(rest.session.id, 'extend', min(40))).toMatchObject({
      status: 'completed',
      endedAt: min(35),
      focusedSeconds: 300,
    })
  })

  it("is null for a missing session and for someone else's", async () => {
    const { session } = await start()
    expect(await command('focus_gone', 'pause', min(1))).toBeNull()
    expect(await command(session.id, 'end', min(1), OTHER)).toBeNull()
    expect((await rowOf(session.id)).status).toBe('running')
  })
})

describe('a Timer run with the pads', () => {
  const pads = async () => ({
    scratchpad: (await getScratchpad(db, USER)).text,
    todoPad: (await getTodoPad(db, USER)).text,
  })
  const ended = { id: 'timer-1', label: 'Pasta', seconds: 600, doneAt: min(10) }
  const starts = { id: 'timer-2', label: '', seconds: 300, endsAt: min(35) }
  const alerts = () => db.select().from(schema.timerAlerts)

  it('saves the scratchpad to a row of its own when put away, and the pad empties', async () => {
    await setScratchpad(db, USER, { text: 'call the bank\n' }, min(5))
    const { session, pads: after } = await focus.handTimerPads(db, USER, { ended }, min(12))

    expect(session).toMatchObject({
      kind: 'timer',
      status: 'completed',
      label: 'Pasta',
      notes: 'call the bank',
      startedAt: min(0),
      endedAt: min(10),
      focusedSeconds: 600,
    })
    expect(after.scratchpad).toBe('')
    expect(await pads()).toMatchObject({ scratchpad: '' })
    // The echo is exactly the row the client writes back.
    expect(focus.toFocusSession(await rowOf('timer-1'))).toEqual(session)
  })

  it("takes the device's edit over the saved copy", async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    const { session } = await focus.handTimerPads(db, USER, { ended, scratchpad: 'call the bank\nreply to Sam' }, min(12))
    expect(session?.notes).toBe('call the bank\nreply to Sam')
    expect((await pads()).scratchpad).toBe('')
  })

  it('keeps the run with no notes when the pad is empty', async () => {
    const { session } = await focus.handTimerPads(db, USER, { ended }, min(12))
    expect(session).toMatchObject({ kind: 'timer', notes: '', plannedSeconds: 600, focusedSeconds: 600 })
    expect((await focus.listFocusSessions(db, USER)).map((s) => s.id)).toEqual(['timer-1'])
  })

  it('leaves no row for a run put away at once with nothing on the pad', async () => {
    const early = { ...ended, ran: 0 }
    expect((await focus.handTimerPads(db, USER, { ended: early }, min(12))).session).toBeNull()
    expect(await focus.listFocusSessions(db, USER)).toEqual([])
  })

  it('brings the Todo pad over on a start, and sets its push in the same request', async () => {
    await setTodoPad(db, USER, { text: '- next up' }, min(1))
    const { pads: after } = await focus.handTimerPads(db, USER, { starts }, min(30))
    expect(after).toEqual({ scratchpad: '- next up', todoPad: '' })
    expect((await alerts()).map((a) => a.id)).toEqual(['timer-2'])
  })

  it("makes a start the account's timer, and a put away ends it", async () => {
    const { timer } = await focus.handTimerPads(db, USER, { starts }, min(30))
    expect(timer).toEqual({ ...starts, status: 'running' })
    expect(await getTimer(db, USER, min(31))).toEqual({ timer })
    const done = { id: starts.id, label: '', seconds: 300, doneAt: min(35) }
    expect((await focus.handTimerPads(db, USER, { ended: done }, min(36))).timer).toBeNull()
    expect(await getTimer(db, USER, min(36))).toEqual({ timer: null })
  })

  it('leaves a timer another device started since when one is put away', async () => {
    await focus.handTimerPads(db, USER, { starts }, min(30))
    const { timer } = await focus.handTimerPads(db, USER, { ended }, min(31))
    expect(timer?.id).toBe('timer-2')
  })

  it('finishes a running timer early with Done, keeping how long it ran', async () => {
    await focus.handTimerPads(db, USER, { starts }, min(30))
    await setScratchpad(db, USER, { text: 'call the bank' }, min(31))
    const early = { id: starts.id, label: '', seconds: 300, doneAt: min(32), ran: 120 }
    const { session, timer, pads: after } = await focus.handTimerPads(db, USER, { ended: early }, min(32))

    expect(timer).toBeNull()
    expect(await getTimer(db, USER, min(33))).toEqual({ timer: null })
    expect(await alerts()).toEqual([])
    expect(session).toMatchObject({
      kind: 'timer',
      notes: 'call the bank',
      plannedSeconds: 300,
      focusedSeconds: 120,
      startedAt: min(30),
      endedAt: min(32),
    })
    expect(after.scratchpad).toBe('')
  })

  it('ends a timer another device paused when Done finishes it early here', async () => {
    const { timer: running } = await focus.handTimerPads(db, USER, { starts }, min(30))
    await putTimer(db, USER, { next: { id: starts.id, label: '', seconds: 300, status: 'paused', left: 200 }, base: running }, min(31))
    const early = { id: starts.id, label: '', seconds: 300, doneAt: min(32), ran: 120 }
    expect((await focus.handTimerPads(db, USER, { ended: early }, min(32))).timer).toBeNull()
  })

  it('takes first and then brings the Todo pad over on Again', async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    await setTodoPad(db, USER, { text: '- next up' }, min(6))
    const { session, pads: after } = await focus.handTimerPads(db, USER, { ended, starts }, min(30))
    expect(session?.notes).toBe('call the bank')
    expect(after).toEqual({ scratchpad: '- next up', todoPad: '' })
  })

  it('leaves both pads to a live session, and still sets the push', async () => {
    await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    await setTodoPad(db, USER, { text: '- next up' }, min(6))
    const result = await focus.handTimerPads(db, USER, { ended, starts }, min(30))
    // The run is still kept, with no notes.
    expect(result.session).toMatchObject({ id: 'timer-1', kind: 'timer', notes: '' })
    expect(result.pads).toEqual({ scratchpad: 'call the bank', todoPad: '- next up' })
    expect(await alerts()).toHaveLength(1)
  })

  it('changes nothing when the same tap is sent again', async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    await setTodoPad(db, USER, { text: '- next up' }, min(6))
    const first = await focus.handTimerPads(db, USER, { ended, starts, todoPad: '- next up' }, min(30))
    const again = await focus.handTimerPads(db, USER, { ended, starts, todoPad: '- next up' }, min(30))
    expect(again).toEqual(first)
    expect(again.pads).toEqual({ scratchpad: '- next up', todoPad: '' })
  })

  it("keeps another device's save that lands after the pad was read", async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    meanwhile.run = () => setScratchpad(db, USER, { text: 'call the bank\nreply to Sam' }, min(11))
    const { session, pads: after } = await focus.handTimerPads(db, USER, { ended }, min(12))
    expect(session?.notes).toBe('call the bank')
    expect(after.scratchpad).toBe('call the bank\nreply to Sam')
  })

  it('stays out of the stats and the MCP list, and out of the pomodoro count', async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    await focus.handTimerPads(db, USER, { ended }, min(12))
    const { sessions } = await focus.queryFocusSessions(db, USER, {}, min(12))
    expect(sessions).toEqual([])
    const listed = await focus.listFocusSessions(db, USER)
    expect(listed.map((s) => s.id)).toEqual(['timer-1'])
    expect(pomodorosToday(listed, min(12))).toBe(0)
  })

  it('is left alone by a focus start', async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    await focus.handTimerPads(db, USER, { ended }, min(12))
    const { removed, ended: stopped } = await start({}, min(15))
    expect(removed).toEqual([])
    expect(stopped).toEqual([])
    expect((await rowOf('timer-1')).notes).toBe('call the bank')
  })
})

describe('the scratchpad', () => {
  const padText = async (userId = USER) => (await getScratchpad(db, userId)).text
  const end = (id: string, at: number, scratchpad?: string) =>
    focus.runFocusCommand(db, USER, { id, type: 'end', at, scratchpad }, at)

  it('goes into the notes of the focus session that stops, and the pad empties for the next one', async () => {
    const { session } = await start()
    await setScratchpad(db, USER, { text: 'call the bank\nlook up rrule\n' }, min(5))
    const ended = await end(session.id, min(30))

    expect(ended).toMatchObject({ status: 'completed', notes: 'call the bank\nlook up rrule' })
    expect(await padText()).toBe('')
    // The echo is exactly the row the client wrote optimistically.
    expect(focus.toFocusSession(await rowOf(session.id))).toEqual(ended)
  })

  it("takes the device's edit over the saved copy, as its save would have", async () => {
    const { session } = await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    expect(await end(session.id, min(10), 'call the bank\nreply to Sam')).toMatchObject({
      status: 'stopped',
      notes: 'call the bank\nreply to Sam',
    })
    expect(await padText()).toBe('')
  })

  it('goes below the notes the session has already', async () => {
    const { session } = await start()
    await focus.updateFocusSession(db, USER, { id: session.id, notes: 'Drafted the intro' }, min(2))
    expect(await end(session.id, min(30), 'call the bank')).toMatchObject({
      notes: 'Drafted the intro\n\ncall the bank',
    })
  })

  it('goes with the focus session another focus session ends', async () => {
    const first = await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    const second = await start({ scratchpad: 'call the bank\nreply to Sam' }, min(30))
    expect(second.ended).toEqual([
      expect.objectContaining({ id: first.session.id, notes: 'call the bank\nreply to Sam' }),
    ])
    expect(focus.toFocusSession(await rowOf(first.session.id))).toEqual(second.ended[0])
    expect(await padText()).toBe('')
  })

  it('stays on the pad through a break, and goes with the focus session that stops after it', async () => {
    const first = await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    // Even an edit sent along (an older app still hands the pad over) stays
    // with the device, which saves it as usual.
    const rest = await start(
      { kind: 'break', label: 'Short break', plannedSeconds: 300, scratchpad: 'call the bank\nreply to Sam' },
      min(30),
    )
    expect(rest.ended).toEqual([expect.objectContaining({ id: first.session.id, status: 'completed', notes: '' })])
    expect(focus.toFocusSession(await rowOf(first.session.id))).toEqual(rest.ended[0])
    expect(await padText()).toBe('call the bank')

    // Written during the break, then back to work: still on the pad.
    await setScratchpad(db, USER, { text: 'call the bank\nreply to Sam' }, min(32))
    const second = await start({}, min(35))
    expect(second.ended).toEqual([])
    expect(await padText()).toBe('call the bank\nreply to Sam')
    expect(await end(second.session.id, min(60))).toMatchObject({ notes: 'call the bank\nreply to Sam' })
    expect(await padText()).toBe('')
  })

  it('stays on the pad for a pause, a break, an empty pad and a session already over', async () => {
    const { session } = await start()
    await command(session.id, 'pause', min(1))
    expect(await end(session.id, min(2))).toMatchObject({ notes: '' })

    await setScratchpad(db, USER, { text: 'call the bank' }, min(3))
    expect(await end(session.id, min(4))).toMatchObject({ notes: '' })
    const rest = await start({ kind: 'break', label: 'Short break', plannedSeconds: 300 }, min(5))
    await command(rest.session.id, 'end', min(6))
    const work = await start({}, min(7))
    await command(work.session.id, 'pause', min(8))
    expect((await rowOf(rest.session.id))?.notes ?? '').toBe('')
    expect(await padText()).toBe('call the bank')
  })

  it("keeps a line another device saved after the pad was read, for the next session", async () => {
    const { session } = await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    meanwhile.run = () => setScratchpad(db, USER, { text: 'call the bank\nfrom the phone' }, min(30))
    expect(await end(session.id, min(30))).toMatchObject({ notes: 'call the bank' })
    expect(await padText()).toBe('call the bank\nfrom the phone')
  })

  it("leaves the pad alone when the end doesn't go through", async () => {
    const { session } = await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    // Another device paused it between the read and the write.
    meanwhile.run = () =>
      db
        .update(schema.focusSessions)
        .set({ status: 'paused', pausedAt: new Date(min(29)), updatedAt: new Date(min(29)) })
        .where(eq(schema.focusSessions.id, session.id))
    expect(await end(session.id, min(30))).toMatchObject({ status: 'paused', notes: '' })
    expect(await padText()).toBe('call the bank')
  })

  it("stays in its own account", async () => {
    await setScratchpad(db, OTHER, { text: 'theirs' }, min(1))
    const { session } = await start()
    await setScratchpad(db, USER, { text: 'mine' }, min(2))
    expect(await end(session.id, min(30))).toMatchObject({ notes: 'mine' })
    expect(await padText(OTHER)).toBe('theirs')
  })
})

describe('the Todo pad', () => {
  const padText = async (userId = USER) => (await getScratchpad(db, userId)).text
  const todoText = async (userId = USER) => (await getTodoPad(db, userId)).text
  const LIST = '## Acme\n- [ ] fix the pin\n- [/] audit SEO'

  it('comes over onto the scratchpad when a focus session starts, and empties', async () => {
    await setTodoPad(db, USER, { text: `\n${LIST}\n` }, min(1))
    const { pads } = await start({}, min(2))
    expect(await padText()).toBe(LIST)
    expect(await todoText()).toBe('')
    // What the device settles both pads on.
    expect(pads).toEqual({ scratchpad: LIST, todoPad: '' })
  })

  it('comes over once the session that start ends has taken the scratchpad', async () => {
    const first = await start()
    await setScratchpad(db, USER, { text: 'call the bank' }, min(5))
    await setTodoPad(db, USER, { text: LIST }, min(6))
    const second = await start({}, min(30))
    expect(second.ended).toEqual([expect.objectContaining({ id: first.session.id, notes: 'call the bank' })])
    expect(await padText()).toBe(LIST)
    expect(await todoText()).toBe('')
    expect(second.pads).toEqual({ scratchpad: LIST, todoPad: '' })
  })

  it("goes below what's left on the scratchpad, like lines written during a break", async () => {
    const first = await start()
    await command(first.session.id, 'end', min(25))
    await start({ kind: 'break', label: 'Short break', plannedSeconds: 300 }, min(25))
    await setScratchpad(db, USER, { text: 'reply to Sam\n' }, min(27))
    await setTodoPad(db, USER, { text: LIST }, min(28))
    await start({}, min(30))
    expect(await padText()).toBe(`reply to Sam\n\n${LIST}`)
    expect(await todoText()).toBe('')
  })

  it('stays for a stop, a break and a pause, and comes over at the next focus start', async () => {
    const first = await start()
    await setTodoPad(db, USER, { text: LIST }, min(1))
    await command(first.session.id, 'pause', min(2))
    await command(first.session.id, 'end', min(3))
    const rest = await start({ kind: 'break', label: 'Short break', plannedSeconds: 300 }, min(4))
    expect(rest.pads).toBeNull()
    expect(await todoText()).toBe(LIST)
    expect(await padText()).toBe('')
    await start({}, min(10))
    expect(await padText()).toBe(LIST)
    expect(await todoText()).toBe('')
  })

  it("brings the device's unsaved edit over, as its save would have", async () => {
    await setTodoPad(db, USER, { text: LIST }, min(1))
    const { pads } = await start({ todoPad: `${LIST}\n- [ ] reply to Sam` }, min(2))
    expect(pads).toEqual({ scratchpad: `${LIST}\n- [ ] reply to Sam`, todoPad: '' })
    expect(await padText()).toBe(`${LIST}\n- [ ] reply to Sam`)
  })

  it("saves the device's edit even when there's nothing on it to bring over", async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(1))
    await setTodoPad(db, USER, { text: LIST }, min(1))
    const { pads } = await start({ todoPad: ' \n' }, min(2))
    expect(pads).toEqual({ scratchpad: 'call the bank', todoPad: ' \n' })
  })

  it('leaves both pads as they are when another device saved the Todo pad in between', async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(1))
    await setTodoPad(db, USER, { text: LIST }, min(1))
    meanwhile.run = () => setTodoPad(db, USER, { text: `${LIST}\n- [ ] from the phone` }, min(2))
    const { pads } = await start({}, min(2))
    expect(pads).toEqual({ scratchpad: 'call the bank', todoPad: `${LIST}\n- [ ] from the phone` })
  })

  it('leaves both pads as they are when another device saved the scratchpad in between', async () => {
    await setScratchpad(db, USER, { text: 'call the bank' }, min(1))
    await setTodoPad(db, USER, { text: LIST }, min(1))
    meanwhile.run = () => setScratchpad(db, USER, { text: 'call the bank\nfrom the phone' }, min(2))
    const { pads } = await start({}, min(2))
    expect(pads).toEqual({ scratchpad: 'call the bank\nfrom the phone', todoPad: LIST })
  })

  it("stays on the Todo pad when it won't fit on the scratchpad", async () => {
    const full = 'x'.repeat(SCRATCHPAD_MAX - 10)
    await setScratchpad(db, USER, { text: full }, min(1))
    await setTodoPad(db, USER, { text: LIST }, min(1))
    const { pads } = await start({}, min(2))
    expect(pads).toEqual({ scratchpad: full, todoPad: LIST })
  })

  it("doesn't come over twice for a start sent again", async () => {
    await setTodoPad(db, USER, { text: LIST }, min(1))
    const first = await start({ id: 'focus_retried' }, min(2))
    await setTodoPad(db, USER, { text: '- [ ] for the session after' }, min(3))
    const again = await start({ id: 'focus_retried' }, min(2))
    expect(again.session).toEqual(first.session)
    expect(again.pads).toEqual({ scratchpad: LIST, todoPad: '- [ ] for the session after' })
    expect(await padText()).toBe(LIST)
  })

  it('stays in its own account', async () => {
    await setTodoPad(db, OTHER, { text: 'theirs' }, min(1))
    await setTodoPad(db, USER, { text: 'mine' }, min(1))
    await start({}, min(2))
    expect(await padText()).toBe('mine')
    expect(await todoText(OTHER)).toBe('theirs')
    expect(await padText(OTHER)).toBe('')
  })

  it('is read and written through the MCP tools, in the caller\'s account only', async () => {
    const ctx = { db, userId: USER, d1: undefined as never }
    const call = (name: string, args: unknown, userId = USER) => TOOLS_BY_NAME.get(name)!.handler({ ...ctx, userId }, args)
    await call('update_todo_pad', { text: '## Acme' })
    await call('update_todo_pad', { append: '- [ ] fix the pin' })
    expect(await call('get_todo_pad', {})).toMatchObject({ text: '## Acme\n- [ ] fix the pin' })
    expect(await call('get_todo_pad', {}, OTHER)).toEqual({ text: '', updatedAt: null })
    await expect(call('update_todo_pad', {})).rejects.toThrow(/either/)
    // And a start brings what the assistant wrote over onto the scratchpad.
    await start({}, min(2))
    expect(await padText()).toBe('## Acme\n- [ ] fix the pin')
    expect(await call('get_todo_pad', {})).toMatchObject({ text: '' })
  })
})

describe('update', () => {
  it('puts a live session on a task, which starts the task', async () => {
    const { session } = await start()
    const task = await tasks.createTask(db, USER, { title: 'Plan the week', projectId: null })
    const res = await focus.updateFocusSession(db, USER, { id: session.id, taskIds: [task.id], notes: 'outline' })

    expect(res!.session).toMatchObject({ tasks: [{ id: task.id, title: 'Plan the week' }], label: '', notes: 'outline' })
    expect(res!.tasks.map((t) => t.status)).toEqual(['in_progress'])
    expect(focus.toFocusSession(await rowOf(session.id))).toEqual(res!.session)
  })

  it('adds a task to a live session and starts only that one', async () => {
    const first = await tasks.createTask(db, USER, { title: 'First', projectId: null })
    const second = await tasks.createTask(db, USER, { title: 'Second', projectId: null })
    const { session } = await start({ taskIds: [first.id] })
    // Put back to open by hand while the session runs: adding another task leaves it be.
    await tasks.setStatus(db, USER, first.id, 'open')
    const res = await focus.updateFocusSession(db, USER, { id: session.id, taskIds: [first.id, second.id] })

    expect(res!.session.tasks.map((t) => t.title)).toEqual(['First', 'Second'])
    expect(res!.tasks.map((t) => [t.title, t.status])).toEqual([['Second', 'in_progress']])
    expect((await tasks.getTask(db, USER, first.id))!.status).toBe('open')
  })

  it('keeps a task deleted since, with its title, when the list changes', async () => {
    const gone = await tasks.createTask(db, USER, { title: 'Gone soon', projectId: null })
    const kept = await tasks.createTask(db, USER, { title: 'Kept', projectId: null })
    const { session } = await start({ taskIds: [gone.id] })
    await command(session.id, 'end', min(30))
    await tasks.deleteTask(db, USER, gone.id)

    const res = await focus.updateFocusSession(db, USER, { id: session.id, taskIds: [gone.id, kept.id] })
    expect(res!.session.tasks).toEqual([
      { id: gone.id, title: 'Gone soon' },
      { id: kept.id, title: 'Kept' },
    ])
    // An ended session starts nothing.
    expect(res!.tasks).toEqual([])
    await expect(focus.updateFocusSession(db, USER, { id: session.id, taskIds: ['task_never'] })).rejects.toThrow(
      /not found/,
    )
  })

  it('takes the tasks off, with a free label instead', async () => {
    const task = await tasks.createTask(db, USER, { title: 'Plan', projectId: null })
    const { session } = await start({ taskIds: [task.id] })
    const res = await focus.updateFocusSession(db, USER, { id: session.id, taskIds: [], label: 'Just thinking' })
    expect(res!.session).toMatchObject({ tasks: [], label: 'Just thinking' })

    // Tasks and a label replace each other: tasks win, and a label alone clears them.
    const back = await focus.updateFocusSession(db, USER, { id: session.id, taskIds: [task.id], label: 'x' })
    expect(back!.session).toMatchObject({ tasks: [{ id: task.id, title: 'Plan' }], label: '' })
    const words = await focus.updateFocusSession(db, USER, { id: session.id, label: 'Reading' })
    expect(words!.session).toMatchObject({ tasks: [], label: 'Reading' })
  })

  it('fixes how long an ended session ran, and not a live one', async () => {
    const { session } = await start({ mode: 'stopwatch', plannedSeconds: null })
    await expect(focus.updateFocusSession(db, USER, { id: session.id, focusedSeconds: 60 })).rejects.toThrow(
      /Stop the session/,
    )
    await command(session.id, 'pause', min(10))
    await command(session.id, 'resume', min(12))
    await command(session.id, 'end', min(300))

    const res = await focus.updateFocusSession(db, USER, { id: session.id, focusedSeconds: 45 * 60 })
    // It started at 9:00 and paused for two minutes, so 45 minutes ends at 9:47.
    expect(res!.session).toMatchObject({ focusedSeconds: 45 * 60, endedAt: min(47) })
  })

  it("won't put a break on a task, and is null for a missing session", async () => {
    const task = await tasks.createTask(db, USER, { title: 'Plan', projectId: null })
    const { session } = await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' })
    await expect(focus.updateFocusSession(db, USER, { id: session.id, taskIds: [task.id] })).rejects.toThrow(/break/)
    expect(await focus.updateFocusSession(db, USER, { id: 'focus_gone', notes: 'x' })).toBeNull()
  })
})

describe('list', () => {
  it('reads a window, keeps the live session in the app window, and stays in its account', async () => {
    const old = await start({}, min(-3 * 24 * 60))
    await command(old.session.id, 'pause', min(-3 * 24 * 60 + 5))
    await start({}, min(0))
    await start({}, min(60))
    await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' }, min(90))
    await start({}, min(95), OTHER)

    const windowed = await focus.listFocusSessions(db, USER, { since: min(-60), kind: 'focus' })
    expect(windowed.map((s) => s.startedAt)).toEqual([min(60), min(0)])
    expect(await focus.listFocusSessions(db, USER, { since: min(-60), until: min(30) })).toHaveLength(1)
    // The break row is live now, so the app's window takes it whenever it began.
    const app = await focus.listFocusSessions(db, USER, { since: min(30), includeLive: true })
    expect(app.map((s) => s.kind)).toEqual(['break', 'focus'])
  })

  it("stays under D1's bound-parameter cap", async () => {
    for (let i = 0; i < 120; i++) await start({}, min(i * 30))
    widestQuery = 0
    expect(await focus.listFocusSessions(db, USER, { since: 0, includeLive: true })).toHaveLength(120)
    await start({}, min(120 * 30))
    expect(widestQuery).toBeLessThanOrEqual(100)
  })
})

describe('delete', () => {
  it("removes a session, and only the caller's", async () => {
    const { session } = await start()
    await focus.deleteFocusSession(db, OTHER, session.id)
    expect(await rowOf(session.id)).toBeDefined()
    await focus.deleteFocusSession(db, USER, session.id)
    expect(await rowOf(session.id)).toBeUndefined()
  })
})

describe("time's up (the cron)", () => {
  it('takes a focus countdown whose end has passed, once, and leaves it running', async () => {
    const { session } = await start()
    // A stopwatch has no end to pass.
    await start({ mode: 'stopwatch', plannedSeconds: null }, T0, OTHER)
    expect(await focus.takeDueSessions(db, min(24))).toEqual([])

    const due = await focus.takeDueSessions(db, min(26))
    expect(due.map((r) => r.id)).toEqual([session.id])
    expect(focus.toFocusSession(due[0])).toEqual(session)
    // Only its end is cleared, so a tap read before the sweep still lands.
    expect(await rowOf(session.id)).toMatchObject({ endsAt: null, updatedAt: new Date(T0) })
    expect(await focus.takeDueSessions(db, min(27))).toEqual([])
    expect(await command(session.id, 'end', min(40))).toMatchObject({ status: 'completed', focusedSeconds: 40 * 60 })
  })

  it('closes a break at its end', async () => {
    const { session } = await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' })
    const due = await focus.takeDueSessions(db, min(6))
    expect(due.map((r) => focus.toFocusSession(r))).toEqual([
      expect.objectContaining({ id: session.id, status: 'completed', endedAt: min(5), focusedSeconds: 300 }),
    ])
    expect(await focus.takeDueSessions(db, min(7))).toEqual([])
  })

  it('leaves a paused countdown, and one a device already ended', async () => {
    const paused = await start()
    await command(paused.session.id, 'pause', min(5))
    const stopped = await start({}, min(0), OTHER)
    await command(stopped.session.id, 'end', min(10), OTHER)
    expect(await focus.takeDueSessions(db, min(60))).toEqual([])
  })

  it('leaves the end a device on screen rang for, and only that end', async () => {
    const { session } = await start()
    // Someone else's say-so, or another end, changes nothing.
    await focus.acknowledgeTimeUp(db, OTHER, { id: session.id, at: min(25) })
    await focus.acknowledgeTimeUp(db, USER, { id: session.id, at: min(26) })
    expect((await rowOf(session.id)).endsAt).toEqual(new Date(min(25)))

    await focus.acknowledgeTimeUp(db, USER, { id: session.id, at: min(25) })
    expect(await focus.takeDueSessions(db, min(26))).toEqual([])
    expect((await rowOf(session.id)).status).toBe('running')
  })

  it("pushes the owner's browsers that time's up, while it's news", async () => {
    pushToAll.mockClear()
    await db.insert(schema.pushSubscriptions).values({
      id: 'push_1',
      userId: USER,
      endpoint: 'https://push.example/1',
      p256dh: 'key',
      auth: 'secret',
      createdAt: new Date(T0),
    })
    const write = await tasks.createTask(db, USER, { title: 'Write', projectId: null })
    const plan = await tasks.createTask(db, USER, { title: 'Plan', projectId: null })
    const { session } = await start({ taskIds: [write.id, plan.id] })
    const due = await focus.takeDueSessions(db, min(26))
    const env = { VAPID_PRIVATE_JWK: '{}' }

    expect(await focus.sendFocusAlerts(db, {}, due, min(26))).toEqual({
      sent: 0,
      skipped: 'no VAPID key configured',
    })
    expect(pushToAll).not.toHaveBeenCalled()

    expect(await focus.sendFocusAlerts(db, env, due, min(26))).toEqual({ sent: 1, skipped: null })
    expect(pushToAll).toHaveBeenCalledWith(
      db,
      [expect.objectContaining({ id: 'push_1' })],
      {
        title: "Time's up",
        body: '25m on Write, Plan. The timer keeps going until you stop it or take a break.',
        url: '/app/focus',
        tag: `focus-${session.id}`,
      },
      env,
      { ttl: 600 },
    )

    // Taken more than ten minutes after its end (the cron was down): no ping.
    pushToAll.mockClear()
    expect(await focus.sendFocusAlerts(db, env, due, min(40))).toEqual({ sent: 0, skipped: null })
    expect(pushToAll).not.toHaveBeenCalled()
  })

  it('says when a break is over, and sends nothing to someone with no browsers', async () => {
    pushToAll.mockClear()
    await db.insert(schema.pushSubscriptions).values({
      id: 'push_1',
      userId: USER,
      endpoint: 'https://push.example/1',
      p256dh: 'key',
      auth: 'secret',
      createdAt: new Date(T0),
    })
    const env = { VAPID_PRIVATE_JWK: '{}' }
    await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' }, T0, OTHER)
    expect(await focus.sweepDueSessions(db, env, min(6))).toEqual({ due: 1, sent: 0, skipped: null })
    expect(pushToAll).not.toHaveBeenCalled()

    const { session } = await start({ kind: 'break', plannedSeconds: 300, label: 'Short break' }, min(10))
    expect(await focus.sweepDueSessions(db, env, min(16))).toEqual({ due: 1, sent: 1, skipped: null })
    expect(pushToAll).toHaveBeenCalledWith(
      db,
      [expect.objectContaining({ id: 'push_1' })],
      { title: "Break's over", body: 'Ready for the next one?', url: '/app/focus', tag: `focus-${session.id}` },
      env,
      { ttl: 600 },
    )
  })
})

describe('reading it back (MCP)', () => {
  // WITA is UTC+8 all year, so 17:00 UTC on the 21st is already the 22nd there.
  const utc = (day: number, hour: number, minute = 0) => Date.UTC(2026, 8, day, hour, minute)

  async function week() {
    await setTimezone(db, USER, 'Asia/Makassar')
    const work = await createProject(db, USER, { name: 'Work' })
    const a = await tasks.createTask(db, USER, { title: 'Write the report', projectId: work.id })
    const b = await tasks.createTask(db, USER, { title: 'Inbox chores', projectId: null })
    // Each stopped right at its end.
    const done = async (fields: Partial<focus.FocusStartInput>, at: number) => {
      const { session } = await start(fields, at)
      await command(session.id, 'end', at + session.plannedSeconds! * 1000)
    }
    await done({ label: 'Reading', plannedSeconds: 20 * 60 }, utc(20, 2))
    await done({ taskIds: [b.id], plannedSeconds: 50 * 60 }, utc(21, 17))
    await done({ taskIds: [a.id], plannedSeconds: 25 * 60 }, utc(22, 1))
    const live = await start({ taskIds: [a.id], plannedSeconds: 25 * 60 }, utc(22, 9))
    // A break never counts (and a start would have cleared it, so it goes in by hand).
    await db.insert(schema.focusSessions).values({
      id: 'focus_break',
      userId: USER,
      kind: 'break',
      status: 'completed',
      label: 'Short break',
      plannedSeconds: 300,
      startedAt: new Date(utc(22, 1, 30)),
      endedAt: new Date(utc(22, 1, 35)),
      focusedSeconds: 300,
      createdAt: new Date(utc(22, 1, 30)),
      updatedAt: new Date(utc(22, 1, 35)),
    })
    return { a, b, live: live.session, now: utc(22, 9, 10) }
  }

  it('lists sessions by the days they fell on in the account timezone, a live one so far', async () => {
    const { live, now } = await week()
    const all = await focus.queryFocusSessions(db, USER, { from: '2026-09-20', to: '2026-09-22' }, now)
    expect(all).toMatchObject({ from: '2026-09-20', to: '2026-09-22', timezone: 'Asia/Makassar', count: 4 })
    expect(all.sessions[0]).toMatchObject({ id: live.id, status: 'running', focusedSeconds: 600 })

    const today = await focus.queryFocusSessions(db, USER, { from: '2026-09-22', to: '2026-09-22' }, now)
    expect(today.sessions.map((s) => focusName(s))).toEqual(['Write the report', 'Write the report', 'Inbox chores'])
    expect((await focus.queryFocusSessions(db, USER, { from: '2026-09-20', to: '2026-09-22', limit: 1 }, now)).sessions).toHaveLength(1)
  })

  it('totals by day, with the empty days, by task, and by project', async () => {
    const { a, b, now } = await week()
    const range = { from: '2026-09-20', to: '2026-09-22' }

    const byDay = await focus.focusStats(db, USER, range, now)
    expect(byDay).toMatchObject({ groupBy: 'day', totalSeconds: 6300, sessions: 4 })
    expect(byDay.groups.map((g) => [g.key, g.seconds])).toEqual([
      ['2026-09-20', 1200],
      ['2026-09-21', 0],
      ['2026-09-22', 5100],
    ])

    const byTask = await focus.focusStats(db, USER, { ...range, groupBy: 'task' }, now)
    expect(byTask.groups).toEqual([
      { key: b.id, label: 'Inbox chores', seconds: 3000, sessions: 1 },
      { key: a.id, label: 'Write the report', seconds: 2100, sessions: 2 },
      { key: 'label:reading', label: 'Reading', seconds: 1200, sessions: 1 },
    ])

    const byProject = await focus.focusStats(db, USER, { ...range, groupBy: 'project' }, now)
    expect(byProject.groups.map((g) => [g.key === a.projectId ? 'work' : g.key, g.label, g.seconds])).toEqual([
      ['inbox', 'Inbox', 3000],
      ['work', 'Work', 2100],
      ['none', '(no task)', 1200],
    ])
  })

  it('counts a session on several tasks in full for each, and once for each project', async () => {
    const { a, b, live } = await week()
    await command(live.id, 'end', utc(22, 9, 25))
    const work = a.projectId!
    const c = await tasks.createTask(db, USER, { title: 'Slides', projectId: work })
    // 22:00 on the 22nd in WITA, read right at its end.
    await start({ taskIds: [a.id, b.id, c.id], plannedSeconds: 30 * 60 }, utc(22, 14))
    const range = { from: '2026-09-22', to: '2026-09-22' }
    const later = utc(22, 14, 30)

    const byTask = await focus.focusStats(db, USER, { ...range, groupBy: 'task' }, later)
    expect(byTask.totalSeconds).toBe(3000 + 1500 + 1500 + 1800)
    expect(byTask.groups.map((g) => [g.label, g.seconds, g.sessions])).toEqual([
      ['Write the report', 1500 + 1500 + 1800, 3],
      ['Inbox chores', 3000 + 1800, 2],
      ['Slides', 1800, 1],
    ])
    const byProject = await focus.focusStats(db, USER, { ...range, groupBy: 'project' }, later)
    expect(byProject.groups.map((g) => [g.key === work ? 'work' : g.key, g.seconds, g.sessions])).toEqual([
      ['work', 1500 + 1500 + 1800, 3],
      ['inbox', 3000 + 1800, 2],
    ])
    const onB = await focus.queryFocusSessions(db, USER, { ...range, taskId: b.id }, later)
    expect(onB.sessions.map((s) => s.tasks.length)).toEqual([3, 1])
  })

  it('defaults to the last week, and turns down a backwards or too-long range', async () => {
    const { now } = await week()
    expect(await focus.focusStats(db, USER, {}, now)).toMatchObject({ from: '2026-09-16', to: '2026-09-22' })
    await expect(focus.focusStats(db, USER, { from: '2026-09-22', to: '2026-09-20' }, now)).rejects.toThrow(/after/)
    await expect(focus.focusStats(db, USER, { from: '2025-01-01', to: '2026-09-22' }, now)).rejects.toThrow(/366/)
    expect((await focus.focusStats(db, USER, { from: '2025-01-01', to: '2026-09-22', groupBy: 'task' }, now)).sessions).toBe(4)
  })

  it('answers through the MCP tools, in the caller\'s account only', async () => {
    await week()
    const ctx = { db, userId: USER, d1: undefined as never }
    const list = (await TOOLS_BY_NAME.get('list_focus_sessions')!.handler(ctx, { from: '2026-09-20', to: '2026-09-21' })) as {
      sessions: { label: string }[]
    }
    expect(list.sessions.map((s) => s.label)).toEqual(['Reading'])
    const stats = (await TOOLS_BY_NAME.get('focus_stats')!.handler(
      { ...ctx, userId: OTHER },
      { from: '2026-09-20', to: '2026-09-22', groupBy: 'task' },
    )) as { totalSeconds: number; groups: unknown[] }
    expect(stats).toMatchObject({ totalSeconds: 0, groups: [] })
    await expect(TOOLS_BY_NAME.get('focus_stats')!.handler(ctx, { groupBy: 'week' })).rejects.toThrow()
  })
})
