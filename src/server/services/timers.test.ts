import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DB } from '@/db'
import { pushSubscriptions, timerAlerts, user } from '@/db/schema'
import { pushToAll } from './push'
import { freshDb } from './test-db'
import * as timers from './timers'

vi.mock('./push', () => ({ pushToAll: vi.fn(async (_db, targets: unknown[]) => targets.length) }))

const T0 = Date.UTC(2026, 9, 31, 8, 0, 0)
const min = (n: number) => T0 + n * 60_000
const U1 = 'u1'
const U2 = 'u2'
const ENV = { VAPID_PRIVATE_JWK: 'key' }

let db: DB

const base = (id = 't1', label = '') => ({ id, label, seconds: 300 })
const running = (id = 't1', endsAt = min(5), label = '') => ({ ...base(id, label), status: 'running' as const, endsAt })
const alert = (id = 't1', endsAt = min(5), label = '') => ({ next: running(id, endsAt, label) })
const ids = async () => (await db.select().from(timerAlerts)).map((r) => r.id).sort()

beforeEach(async () => {
  vi.mocked(pushToAll).mockClear()
  db = freshDb()
  const person = (id: string) => ({
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: false,
    createdAt: new Date(T0),
    updatedAt: new Date(T0),
  })
  await db.insert(user).values([person(U1), person(U2)])
})

describe('the timer', () => {
  it('is the same on every device: what one sets, another reads', async () => {
    const t = running()
    expect(await timers.putTimer(db, U1, { next: t })).toEqual({ timer: t })
    expect(await timers.getTimer(db, U1, min(1))).toEqual({ timer: t })
    expect(await timers.getTimer(db, U2, min(1))).toEqual({ timer: null })
  })

  it('takes a tap made on the timer as it stands', async () => {
    const t = running()
    await timers.putTimer(db, U1, { next: t })
    const paused = { ...base(), status: 'paused' as const, left: 240 }
    expect(await timers.putTimer(db, U1, { next: paused, base: t }, min(1))).toEqual({ timer: paused })
    expect(await ids()).toEqual([])
  })

  it('turns down a tap made on an out-of-date copy, and answers with what is there', async () => {
    const t = running()
    await timers.putTimer(db, U1, { next: t })
    const paused = { ...base(), status: 'paused' as const, left: 240 }
    await timers.putTimer(db, U1, { next: paused, base: t }, min(1))
    // Another device still had it running and rang for it.
    const done = { ...base(), status: 'done' as const, doneAt: min(5) }
    expect(await timers.putTimer(db, U1, { next: done, base: t }, min(5))).toEqual({ timer: paused })
    // And a cancel made on the old copy leaves it too.
    expect(await timers.putTimer(db, U1, { next: null, base: t }, min(5))).toEqual({ timer: paused })
  })

  it('counts one running past its end as the same as it gone off', async () => {
    const t = running()
    await timers.putTimer(db, U1, { next: t })
    // A device that rang for it puts it away; the server never heard it go off.
    const done = { ...base(), status: 'done' as const, doneAt: min(5) }
    expect(await timers.putTimer(db, U1, { next: null, base: done }, min(6))).toEqual({ timer: null })
  })

  it('lets a start go over whatever is there', async () => {
    await timers.putTimer(db, U1, { next: running() })
    const next = { ...running('t2', min(9)), seconds: 60 }
    expect(await timers.putTimer(db, U1, { next }, min(8))).toEqual({ timer: next })
    expect(await ids()).toEqual(['t2'])
  })

  it('reads one that went off long ago as none', async () => {
    await timers.putTimer(db, U1, { next: { ...base(), status: 'done', doneAt: min(5) } })
    expect((await timers.getTimer(db, U1, min(10))).timer).not.toBeNull()
    expect((await timers.getTimer(db, U1, min(40))).timer).toBeNull()
  })

  it('turns down what makes no sense', async () => {
    await expect(timers.putTimer(db, U1, { next: { ...running(), seconds: 0 } })).rejects.toThrow()
    await expect(timers.putTimer(db, U1, { next: { ...running(), label: 'x'.repeat(101) } })).rejects.toThrow()
  })
})

describe('the alert', () => {
  it('moves with a resume or +1 min', async () => {
    const t = running()
    await timers.putTimer(db, U1, { next: t })
    await timers.putTimer(db, U1, { next: { ...t, seconds: 360, endsAt: min(6) }, base: t })
    const rows = await db.select().from(timerAlerts)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ seconds: 360, endsAt: new Date(min(6)) })
  })

  it("can't touch another user's", async () => {
    await timers.putTimer(db, U1, { next: running() })
    await timers.putTimer(db, U2, { next: running('t1', min(50)) })
    const rows = await db.select().from(timerAlerts)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ userId: U1, endsAt: new Date(min(5)) })
    await timers.putTimer(db, U2, { next: null })
    expect(await ids()).toEqual(['t1'])
  })

  it('goes when it is paused, cancelled or rung for on screen', async () => {
    const t = running()
    await timers.putTimer(db, U1, { next: t })
    await timers.putTimer(db, U1, { next: { ...base(), status: 'done', doneAt: min(5) }, base: t }, min(5))
    expect(await ids()).toEqual([])
  })
})

describe("timer's up (the cron)", () => {
  it('takes what is due, once', async () => {
    await timers.putTimer(db, U1, alert('soon', min(1)))
    await timers.putTimer(db, U2, alert('later', min(9)))
    expect((await timers.takeDueTimers(db, min(2))).map((r) => r.id)).toEqual(['soon'])
    expect(await timers.takeDueTimers(db, min(2))).toEqual([])
    expect(await ids()).toEqual(['later'])
  })

  it("pushes to the owner's devices, opening the Timer", async () => {
    await db.insert(pushSubscriptions).values(
      [U1, U2].map((userId) => ({
        id: `sub-${userId}`,
        endpoint: `https://push.example/${userId}`,
        userId,
        p256dh: 'p',
        auth: 'a',
        createdAt: new Date(T0),
      })),
    )
    await timers.putTimer(db, U1, alert('t1', min(1), 'Pasta'))
    const result = await timers.sweepDueTimers(db, ENV, min(2))
    expect(result).toEqual({ due: 1, sent: 1, skipped: null })
    const [, targets, payload] = vi.mocked(pushToAll).mock.calls[0]
    expect(targets.map((t) => t.userId)).toEqual([U1])
    expect(payload).toEqual({ title: "Timer's up", body: 'Pasta', url: '/app/timer', tag: 'timer-t1' })
  })

  it('says how long it was when it has no name', async () => {
    await db.insert(pushSubscriptions).values({
      id: 'sub-u1',
      endpoint: 'https://push.example/u1',
      userId: U1,
      p256dh: 'p',
      auth: 'a',
      createdAt: new Date(T0),
    })
    await timers.putTimer(db, U1, alert())
    await timers.sweepDueTimers(db, ENV, min(6))
    expect(vi.mocked(pushToAll).mock.calls[0][2].body).toBe('5m timer')
  })

  it('drops an old end without a push', async () => {
    await timers.putTimer(db, U1, alert('t1', min(1)))
    expect(await timers.sweepDueTimers(db, ENV, min(30))).toEqual({ due: 1, sent: 0, skipped: null })
    expect(pushToAll).not.toHaveBeenCalled()
    expect(await ids()).toEqual([])
  })

  it('still takes it with no VAPID key', async () => {
    await timers.putTimer(db, U1, alert('t1', min(1)))
    expect(await timers.sweepDueTimers(db, {}, min(2))).toEqual({ due: 1, sent: 0, skipped: 'no VAPID key configured' })
    expect(await ids()).toEqual([])
  })
})
