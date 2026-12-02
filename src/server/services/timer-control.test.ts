// Driving the countdown Timer from outside the app (MCP, REST): each action
// lands on the account's timer the way a tap does, and the runs it puts away
// show up in the Timer's history with the scratchpad as their notes.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import { user } from '@/db/schema'
import { TOOLS_BY_NAME } from '../mcp/tools'
import { queryTimerRuns, startFocusNow } from './focus'
import { getScratchpad, getTodoPad, setScratchpad, setTodoPad } from './scratchpad'
import { freshDb } from './test-db'
import { getTimerNow, runTimerAction, startTimerNow } from './timer-control'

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

const act = (action: 'pause' | 'resume' | 'add_minute' | 'done' | 'cancel', at: number) =>
  runTimerAction(db, USER, { action }, at)
const runs = (at = min(60)) => queryTimerRuns(db, USER, {}, at)

describe('starting the timer', () => {
  it('starts a countdown every device reads, in this account only', async () => {
    expect(await getTimerNow(db, USER, T0)).toEqual({ timer: null })
    const { timer } = await startTimerNow(db, USER, { minutes: 5, label: ' Tea ' }, T0)
    expect(timer).toMatchObject({ label: 'Tea', seconds: 300, status: 'running', secondsLeft: 300, endsAt: min(5) })
    expect((await getTimerNow(db, USER, min(1))).timer).toMatchObject({ secondsLeft: 240 })
    expect(await getTimerNow(db, OTHER, min(1))).toEqual({ timer: null })
  })

  it('adds minutes and seconds, and turns down a length out of range', async () => {
    const { timer } = await startTimerNow(db, USER, { minutes: 1, seconds: 30 }, T0)
    expect(timer?.seconds).toBe(90)
    await expect(startTimerNow(db, USER, {}, T0)).rejects.toThrow(/at least 1 second/)
    await expect(startTimerNow(db, USER, { minutes: 24 * 60 }, T0)).rejects.toThrow(/23:59:59/)
  })

  it('will not go over one still running unless told to', async () => {
    await startTimerNow(db, USER, { minutes: 5 }, T0)
    await expect(startTimerNow(db, USER, { minutes: 10 }, min(1))).rejects.toThrow(/already running \(04:00 left\)/)
    const { timer, saved } = await startTimerNow(db, USER, { minutes: 10, replace: true }, min(1))
    expect(timer).toMatchObject({ seconds: 600, status: 'running' })
    // The one it replaced was dropped, not kept.
    expect(saved).toBeNull()
    expect((await runs()).count).toBe(0)
  })

  it('puts one that went off away first, into the history', async () => {
    const first = await startTimerNow(db, USER, { minutes: 5, label: 'Pasta' }, T0)
    const { saved, timer } = await startTimerNow(db, USER, { minutes: 3 }, min(7))
    expect(saved).toMatchObject({ id: first.timer!.id, kind: 'timer', focusedSeconds: 300, endedAt: min(5) })
    expect(timer).toMatchObject({ seconds: 180, status: 'running' })
  })

  it('brings the Todo pad over onto the scratchpad, unless a focus session owns them', async () => {
    await setTodoPad(db, USER, { text: '- [ ] next' }, T0)
    await startTimerNow(db, USER, { minutes: 5 }, min(1))
    expect((await getScratchpad(db, USER)).text).toBe('- [ ] next')
    expect((await getTodoPad(db, USER)).text).toBe('')

    await act('cancel', min(2))
    await startFocusNow(db, USER, {}, min(3))
    await setTodoPad(db, USER, { text: '- [ ] later' }, min(4))
    await startTimerNow(db, USER, { minutes: 5 }, min(5))
    expect((await getTodoPad(db, USER)).text).toBe('- [ ] later')
  })
})

describe('acting on it', () => {
  it('pauses and resumes where it was', async () => {
    await startTimerNow(db, USER, { minutes: 5 }, T0)
    expect((await act('pause', min(1))).timer).toMatchObject({ status: 'paused', secondsLeft: 240, endsAt: null })
    // Pausing again changes nothing.
    expect((await act('pause', min(2))).timer).toMatchObject({ status: 'paused', secondsLeft: 240 })
    expect((await act('resume', min(3))).timer).toMatchObject({ status: 'running', endsAt: min(7) })
  })

  it('adds a minute, and gives one that went off a minute more', async () => {
    await startTimerNow(db, USER, { minutes: 5, label: 'Eggs' }, T0)
    expect((await act('add_minute', min(1))).timer).toMatchObject({ seconds: 360, endsAt: min(6) })
    const { timer } = await act('add_minute', min(8))
    expect(timer).toMatchObject({ label: 'Eggs', seconds: 60, status: 'running', endsAt: min(9) })
  })

  it('reads one past its end as gone off, which pause and resume leave alone', async () => {
    await startTimerNow(db, USER, { minutes: 5 }, T0)
    expect((await getTimerNow(db, USER, min(6))).timer).toMatchObject({ status: 'done', doneAt: min(5), secondsLeft: 0 })
    await expect(act('pause', min(6))).rejects.toThrow(/already went off/)
  })

  it('done finishes a running one early, keeping how long it ran and the scratchpad', async () => {
    await startTimerNow(db, USER, { minutes: 5, label: 'Stretch' }, T0)
    await setScratchpad(db, USER, { text: 'felt good' }, min(1))
    const { timer, saved } = await act('done', min(2))
    expect(timer).toBeNull()
    expect(saved).toMatchObject({ kind: 'timer', label: 'Stretch', focusedSeconds: 120, plannedSeconds: 300 })
    expect(saved?.notes).toContain('felt good')
    expect((await getScratchpad(db, USER)).text).toBe('')
    expect(await getTimerNow(db, USER, min(3))).toEqual({ timer: null })

    const history = await runs()
    expect(history).toMatchObject({ count: 1, totalSeconds: 120, timezone: 'UTC' })
    expect(history.runs[0]).toMatchObject({ label: 'Stretch', seconds: 300, ran: 120, finishedEarly: true })
  })

  it('done on one that went off keeps its whole length', async () => {
    await startTimerNow(db, USER, { minutes: 5 }, T0)
    const { saved } = await act('done', min(9))
    expect(saved).toMatchObject({ focusedSeconds: 300, endedAt: min(5) })
    expect((await runs()).runs[0]).toMatchObject({ ran: 300, finishedEarly: false })
  })

  it('cancel drops it with no record, and the pad stays', async () => {
    await startTimerNow(db, USER, { minutes: 5 }, T0)
    await setScratchpad(db, USER, { text: 'keep me' }, min(1))
    expect(await act('cancel', min(2))).toEqual({ timer: null })
    expect((await runs()).count).toBe(0)
    expect((await getScratchpad(db, USER)).text).toBe('keep me')
  })

  it('says so when there is no timer', async () => {
    await expect(act('pause', T0)).rejects.toThrow('No timer is set.')
  })
})

describe('through the MCP tools', () => {
  it('is wired to the same services', async () => {
    const call = (name: string, args: unknown) => TOOLS_BY_NAME.get(name)!.handler({ db, userId: USER, d1: undefined as never }, args)
    expect(await call('get_timer', {})).toEqual({ timer: null })
    const started = (await call('start_timer', { seconds: 90, label: 'Plank' })) as Awaited<ReturnType<typeof startTimerNow>>
    expect(started.timer).toMatchObject({ label: 'Plank', seconds: 90, status: 'running' })
    const done = (await call('timer_action', { action: 'done' })) as Awaited<ReturnType<typeof runTimerAction>>
    expect(done.timer).toBeNull()
    expect(await call('list_timer_runs', {})).toHaveProperty('runs')
    await expect(call('timer_action', { action: 'nap' })).rejects.toThrow()
  })
})
