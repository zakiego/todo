// Web Push delivery, shared by everything that notifies: a notification to a
// browser subscription, encrypted to its keys and signed with the app's VAPID
// key. Needs VAPID_PRIVATE_JWK; without it nothing is sent (see README).
import { inArray } from 'drizzle-orm'
import { buildPushHTTPRequest } from '@pushforge/builder'
import type { DB } from '@/db'
import { pushSubscriptions } from '@/db/schema'
import type { PushSubscriptionRow } from '@/db/schema'

// What the service worker gets and turns into a notification (src/sw.js). A
// type alias, not an interface: the push library's payload type wants a plain
// JSON shape, which an interface can't be assigned to.
export type PushPayload = {
  title: string
  body: string
  /** Where tapping the notification goes. */
  url: string
  /** The task it's about, if any. */
  taskId?: string
  /** A later notification with the same tag replaces this one instead of stacking. */
  tag?: string
}

export interface PushEnv {
  VAPID_PRIVATE_JWK?: string
  VAPID_SUBJECT?: string
}

export interface PushOptions {
  /** How long the push service keeps trying a device that's offline, in seconds. */
  ttl?: number
}

/**
 * Send one notification to one browser. Returns false when the push service
 * says the subscription is gone (404/410), which is the signal to forget it.
 */
export async function pushTo(
  sub: PushSubscriptionRow,
  payload: PushPayload,
  env: PushEnv,
  { ttl = 12 * 60 * 60 }: PushOptions = {},
): Promise<boolean> {
  const request = await buildPushHTTPRequest({
    privateJWK: env.VAPID_PRIVATE_JWK!,
    subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    message: {
      payload,
      adminContact: env.VAPID_SUBJECT ?? 'mailto:todo@example.com',
      options: { ttl, urgency: 'high' },
    },
  })
  const response = await fetch(request.endpoint, {
    method: 'POST',
    headers: request.headers as HeadersInit,
    body: request.body,
  })
  if (response.status === 404 || response.status === 410) return false
  if (!response.ok) {
    console.warn(`[push] ${response.status} from ${new URL(sub.endpoint).host}`)
  }
  return true
}

/**
 * Push one notification to each of these subscriptions (one user's browsers),
 * and forget the ones the push service reports gone. A send that throws is
 * logged and counted as delivered, so a flaky endpoint isn't dropped for it.
 * Returns how many browsers took it.
 */
export async function pushToAll(
  db: DB,
  targets: PushSubscriptionRow[],
  payload: PushPayload,
  env: PushEnv,
  options?: PushOptions,
): Promise<number> {
  const results = await Promise.all(
    targets.map(async (sub) => {
      try {
        return await pushTo(sub, payload, env, options)
      } catch (e) {
        console.warn(`[push] ${(e as Error).message}`)
        return true
      }
    }),
  )
  const gone = targets.filter((_, i) => !results[i]).map((s) => s.endpoint)
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.endpoint, gone))
  return results.filter(Boolean).length
}
