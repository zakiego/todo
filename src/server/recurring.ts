// Server functions for recurring-task rules, thin wrappers that authenticate
// and delegate to the shared services layer (the MCP tools use the same one).
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getDb } from '@/db'
import { requireUserId } from './session'
import { getTimezone } from './services/settings'
import * as svc from './services/recurring'
import { todayInTimezone } from '@/lib/date'

export const fetchRecurring = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.listRecurring(getDb(), userId)
})

/**
 * Create a rule and materialize whatever it already owes, so a task set to
 * repeat daily from today appears today rather than after the next cron run.
 * Takes the editor's own `id` for the rule, so a send it retries lands once;
 * the shared schema, which the MCP tool uses too, stays without it.
 */
export const createRecurring = createServerFn({ method: 'POST' })
  .validator(svc.recurringInput.extend({ id: z.string().min(1).max(64).optional() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    const db = getDb()
    const { id, ...input } = data
    const rule = await svc.createRecurring(db, userId, input, { id })
    const today = todayInTimezone(await getTimezone(db, userId))
    const { created } = await svc.runRecurring(db, userId, today)
    return { rule, created }
  })

/** Stop a repeat. The tasks the rule already made stay, as plain tasks. */
export const deleteRecurring = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteRecurring(getDb(), userId, data.id)
  })
