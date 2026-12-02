// Reminders that actually arrive: the push subscriptions a browser hands over,
// and the once-a-minute sweep that turns a task's `reminders` into Web Push
// messages.
//
// Tasks store wall-clock dates and times, so "10 minutes before" only becomes an
// instant once you know the account's timezone (src/lib/reminders.ts does that
// bit). Every send is recorded, because the sweep looks a few minutes back to
// survive a missed run and must not send the same reminder twice.
import { and, eq, gt, inArray, lt, ne } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { pushSubscriptions, reminderSends, tasks, userPrefs } from '@/db/schema'
import { newId } from '@/lib/id'
import { reminderBody, reminderTimes } from '@/lib/reminders'
import type { Reminder } from '@/lib/types'
import { pushToAll, type PushEnv } from './push'
import { appPath } from '@/lib/app-paths'

/** How far back a sweep looks, so one missed minute isn't a missed reminder. */
const LOOKBACK_MS = 10 * 60_000
/** Sends are remembered this long, then pruned. */
const KEEP_SENDS_MS = 7 * 24 * 60 * 60_000

export const pushSubscriptionInput = z.strictObject({
  endpoint: z.string().min(1).max(2048),
  p256dh: z.string().min(1).max(300),
  auth: z.string().min(1).max(200),
  userAgent: z.string().max(400).optional(),
})

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInput>

export async function savePushSubscription(
  db: DB,
  userId: string,
  input: PushSubscriptionInput,
): Promise<{ endpoint: string }> {
  const { endpoint, p256dh, auth, userAgent } = pushSubscriptionInput.parse(input)
  await db
    .insert(pushSubscriptions)
    .values({ id: newId('push'), userId, endpoint, p256dh, auth, userAgent: userAgent ?? '', createdAt: new Date() })
    // The same browser re-subscribing gets new keys on the same endpoint.
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh, auth, userAgent: userAgent ?? '' },
    })
  return { endpoint }
}

export async function deletePushSubscription(db: DB, userId: string, endpoint: string): Promise<{ endpoint: string }> {
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
  return { endpoint }
}

export async function countPushSubscriptions(db: DB, userId: string): Promise<number> {
  const rows = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
  return rows.length
}

interface DueReminder {
  userId: string
  taskId: string
  title: string
  body: string
  fireAt: number
}

function parseReminders(raw: string): Reminder[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Reminder[]) : []
  } catch {
    return []
  }
}

/**
 * Every reminder that came due in the last few minutes and hasn't gone out yet.
 * Only for users with a subscription: without one there's nowhere to send it,
 * and marking it sent would swallow it for good.
 */
export async function dueReminders(db: DB, now: number, userIds: string[]): Promise<DueReminder[]> {
  if (!userIds.length) return []
  const [rows, prefs, alreadySent] = await Promise.all([
    db
      .select({
        id: tasks.id,
        userId: tasks.userId,
        title: tasks.title,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
        reminders: tasks.reminders,
      })
      .from(tasks)
      // Both unclosed statuses: a task you started still wants its reminders.
      // An `inArray` on status keeps `tasks_user_status_idx` usable.
      .where(
        and(
          inArray(tasks.userId, userIds),
          inArray(tasks.status, ['open', 'in_progress']),
          ne(tasks.reminders, '[]'),
        ),
      ),
    db
      .select({ userId: userPrefs.userId, timezone: userPrefs.timezone })
      .from(userPrefs)
      .where(inArray(userPrefs.userId, userIds)),
    db
      .select({ taskId: reminderSends.taskId, fireAt: reminderSends.fireAt })
      .from(reminderSends)
      // Through drizzle's comparison, not a raw sql fragment: D1 only takes
      // primitives as parameters, and the column's timestamp mode is what turns
      // a Date into one.
      .where(gt(reminderSends.fireAt, new Date(now - LOOKBACK_MS))),
  ])
  const zones = new Map(prefs.map((p) => [p.userId, p.timezone]))
  const sent = new Set(alreadySent.map((s) => `${s.taskId}:${s.fireAt.getTime()}`))

  const due: DueReminder[] = []
  for (const row of rows) {
    const tz = zones.get(row.userId) ?? 'UTC'
    const task = { dueDate: row.dueDate, dueTime: row.dueTime, reminders: parseReminders(row.reminders) }
    for (const fireAt of reminderTimes(task, tz)) {
      if (fireAt > now || fireAt <= now - LOOKBACK_MS) continue
      if (sent.has(`${row.id}:${fireAt}`)) continue
      due.push({
        userId: row.userId,
        taskId: row.id,
        title: row.title,
        body: reminderBody(task, tz, now),
        fireAt,
      })
    }
  }
  return due
}

/**
 * The per-minute sweep: find what's due, push it to every browser the user has
 * signed up, and write down what went out. Dead subscriptions are dropped as
 * the push service reports them.
 */
export async function sendDueReminders(
  db: DB,
  env: PushEnv,
  now: number = Date.now(),
): Promise<{ sent: number; skipped: string | null }> {
  if (!env.VAPID_PRIVATE_JWK) return { sent: 0, skipped: 'no VAPID key configured' }
  const subs = await db.select().from(pushSubscriptions)
  if (!subs.length) return { sent: 0, skipped: null }

  const due = await dueReminders(db, now, [...new Set(subs.map((s) => s.userId))])
  let sent = 0
  for (const reminder of due) {
    const targets = subs.filter((s) => s.userId === reminder.userId)
    sent += await pushToAll(
      db,
      targets,
      { title: reminder.title, body: reminder.body, taskId: reminder.taskId, url: appPath(`/?task=${reminder.taskId}`) },
      env,
    )
    // Written whatever the push services said: a retry loop on a failing
    // endpoint would send the same reminder every minute for ten minutes.
    await db
      .insert(reminderSends)
      .values({
        taskId: reminder.taskId,
        userId: reminder.userId,
        fireAt: new Date(reminder.fireAt),
        sentAt: new Date(now),
      })
      .onConflictDoNothing()
  }

  await db.delete(reminderSends).where(lt(reminderSends.sentAt, new Date(now - KEEP_SENDS_MS)))
  return { sent, skipped: null }
}
