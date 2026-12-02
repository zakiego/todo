// The countdown Timer, server side: the account's copy, so every device shows
// the same one, and its push, since a phone that's locked or an app that's
// closed can't ring, so a running timer leaves its end here for the per-minute
// cron. Each device runs its own copy (src/lib/timer.ts) and sends its taps here.
import { and, eq, lte, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { pushSubscriptions, timerAlerts, timers } from '@/db/schema'
import type { TimerAlertRow, TimerRow } from '@/db/schema'
import { formatDuration } from '@/lib/focus'
import { MAX_TIMER_LABEL, MAX_TIMER_SECONDS, parseTimer, sameTimer, type TimerState } from '@/lib/timer'
import { pushToAll, type PushEnv, type PushPayload } from './push'
import { appPath } from '@/lib/app-paths'

/** A timer that ended longer ago than this gets no push: it's old news. */
const ALERT_WITHIN_MS = 10 * 60_000
/** A device that can't be reached within this long doesn't need the push either. */
const ALERT_TTL_S = 600

const timerBase = {
  id: z.string().min(1).max(64),
  label: z.string().max(MAX_TIMER_LABEL),
  seconds: z.number().int().positive().max(MAX_TIMER_SECONDS),
}
const instant = z.number().int().positive()

export const timerAlertInput = z.strictObject({ ...timerBase, endsAt: instant })
export type TimerAlertInput = z.input<typeof timerAlertInput>

export const timerStateInput = z.discriminatedUnion('status', [
  z.strictObject({ ...timerBase, status: z.literal('running'), endsAt: instant }),
  z.strictObject({ ...timerBase, status: z.literal('paused'), left: z.number().int().min(0).max(MAX_TIMER_SECONDS) }),
  z.strictObject({ ...timerBase, status: z.literal('done'), doneAt: instant }),
])

export const timerPutInput = z.strictObject({
  next: timerStateInput.nullable(),
  // The timer as the device had it when tapped. Left out, the tap goes whatever
  // is here, as a start does.
  base: timerStateInput.nullable().optional(),
})
export type TimerPutInput = z.input<typeof timerPutInput>

export async function readTimer(db: DB, userId: string): Promise<TimerRow | undefined> {
  const [row] = await db.select().from(timers).where(eq(timers.userId, userId)).limit(1)
  return row
}

/** The timer a row holds. One that went off a while ago is over, like no timer at all. */
export function timerOf(row: TimerRow | undefined, now: number): TimerState | null {
  if (!row) return null
  try {
    return parseTimer(JSON.parse(row.state), now)
  } catch {
    return null
  }
}

/** The account's timer, or none. */
export async function getTimer(db: DB, userId: string, now: number = Date.now()): Promise<{ timer: TimerState | null }> {
  return { timer: timerOf(await readTimer(db, userId), now) }
}

/** The write behind a running timer's push, for a batch to carry. */
export function timerAlertWrite(db: DB, userId: string, input: TimerAlertInput) {
  const { id, label, seconds, endsAt } = timerAlertInput.parse(input)
  const row = { label, seconds, endsAt: new Date(endsAt) }
  return (
    db
      .insert(timerAlerts)
      .values({ id, userId, ...row })
      // Only over this user's own: anyone else's id is left as it is.
      .onConflictDoUpdate({ target: timerAlerts.id, set: row, where: eq(timerAlerts.userId, userId) })
  )
}

/**
 * The writes that make `next` the account's timer, for a batch to carry: its
 * state, only over the `row` that was read (a tap from another device landing
 * in between is kept), and its push, which only a running timer has.
 */
export function timerWrites(
  db: DB,
  userId: string,
  next: TimerState | null,
  row: TimerRow | undefined,
  now: number,
): BatchItem<'sqlite'>[] {
  const writes: BatchItem<'sqlite'>[] = []
  if (next) {
    const values = { state: JSON.stringify(next), updatedAt: new Date(now) }
    writes.push(
      db
        .insert(timers)
        .values({ userId, ...values })
        .onConflictDoUpdate({ target: timers.userId, set: values, where: row ? eq(timers.state, row.state) : sql`0` }),
    )
  } else if (row) {
    writes.push(db.delete(timers).where(and(eq(timers.userId, userId), eq(timers.state, row.state))))
  }
  // One timer to an account, so any push it has is this timer's.
  writes.push(db.delete(timerAlerts).where(eq(timerAlerts.userId, userId)))
  if (next?.status === 'running') {
    const { id, label, seconds, endsAt } = next
    writes.push(timerAlertWrite(db, userId, { id, label, seconds, endsAt }))
  }
  return writes
}

/**
 * A tap on a device: `next` becomes the account's timer, unless the tap was
 * made on a copy that's out of date (`base` isn't what's here: another device
 * paused it, say), and then it stays as it is. Either way the answer is the
 * timer as it now stands, for the device to settle on.
 */
export async function putTimer(
  db: DB,
  userId: string,
  input: TimerPutInput,
  now: number = Date.now(),
): Promise<{ timer: TimerState | null }> {
  const { next, base } = timerPutInput.parse(input)
  const row = await readTimer(db, userId)
  const current = timerOf(row, now)
  if (base !== undefined && !sameTimer(current, base)) return { timer: current }
  const results = await runBatch(db, [
    ...timerWrites(db, userId, next, row, now),
    db.select().from(timers).where(eq(timers.userId, userId)),
  ])
  return { timer: timerOf((results.at(-1) as TimerRow[])[0], now) }
}

/** Every timer whose end has passed, each taken once: one DELETE … RETURNING, however sweeps overlap. */
export async function takeDueTimers(db: DB, now: number = Date.now()): Promise<TimerAlertRow[]> {
  return db.delete(timerAlerts).where(lte(timerAlerts.endsAt, new Date(now))).returning()
}

function alertFor(t: TimerAlertRow): PushPayload {
  return {
    title: "Timer's up",
    body: t.label || `${formatDuration(t.seconds)} timer`,
    url: appPath('/timer'),
    tag: `timer-${t.id}`,
  }
}

/** The cron's sweep: take what's due and push about it. Taking it doesn't need VAPID; only the push does. */
export async function sweepDueTimers(
  db: DB,
  env: PushEnv,
  now: number = Date.now(),
): Promise<{ due: number; sent: number; skipped: string | null }> {
  const due = await takeDueTimers(db, now)
  const fresh = due.filter((t) => now - t.endsAt.getTime() < ALERT_WITHIN_MS)
  if (!fresh.length) return { due: due.length, sent: 0, skipped: null }
  if (!env.VAPID_PRIVATE_JWK) return { due: due.length, sent: 0, skipped: 'no VAPID key configured' }
  const subs = await db.select().from(pushSubscriptions)
  let sent = 0
  for (const t of fresh) {
    const targets = subs.filter((sub) => sub.userId === t.userId)
    if (targets.length) sent += await pushToAll(db, targets, alertFor(t), env, { ttl: ALERT_TTL_S })
  }
  return { due: due.length, sent, skipped: null }
}
