// Server functions for the account's own settings: the push subscriptions that
// carry reminders, and the timezone those reminders are resolved in.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as reminders from './services/reminders'
import { getTimezone, setTimezone } from './services/settings'

/**
 * What the browser needs to subscribe: the VAPID public key, and whether push
 * is configured at all (it isn't until the keys are set, see README → Deploy).
 */
export const fetchPushConfig = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  const keys = env as unknown as { VAPID_PUBLIC_KEY?: string }
  return {
    // An empty value is as good as none: reminders stay off.
    publicKey: keys.VAPID_PUBLIC_KEY || null,
    subscriptions: await reminders.countPushSubscriptions(getDb(), userId),
    timezone: await getTimezone(getDb(), userId),
  }
})

export const savePushSubscription = createServerFn({ method: 'POST' })
  .validator(reminders.pushSubscriptionInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return reminders.savePushSubscription(getDb(), userId, data)
  })

export const deletePushSubscription = createServerFn({ method: 'POST' })
  .validator(z.object({ endpoint: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return reminders.deletePushSubscription(getDb(), userId, data.endpoint)
  })

// Reminders fire in the account's timezone, so the browser offers to set it
// when it doesn't match.
export const saveTimezone = createServerFn({ method: 'POST' })
  .validator(z.object({ timezone: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return setTimezone(getDb(), userId, data.timezone)
  })
