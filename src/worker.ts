// Cloudflare Worker entry (the `entrypoint` in cloudflare.config.ts). Re-exports
// TanStack Start's SSR fetch handler and adds the Cron Triggers: an hourly one
// that materializes recurring tasks, and a per-minute one that delivers due
// reminders and says when a focus session's time, or a countdown Timer, is up
// (see `triggers` in cloudflare.config.ts).
import startEntry from '@tanstack/react-start/server-entry'
import { legacyRedirect } from '@/lib/app-paths'
import { getDb } from '@/db'
import { runRecurringAllUsers } from '@/server/services/recurring'
import { sendDueReminders } from '@/server/services/reminders'
import { sweepDueSessions } from '@/server/services/focus'
import { sweepDueTimers } from '@/server/services/timers'

const HOURLY = '0 * * * *'

export default {
  // Links from before the app moved under /app get a permanent redirect.
  fetch(request: Request, ...rest: unknown[]) {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const url = new URL(request.url)
      const to = legacyRedirect(url)
      if (to) return Response.redirect(new URL(to, url).toString(), 308)
    }
    return (startEntry.fetch as (request: Request, ...rest: unknown[]) => Promise<Response>)(request, ...rest)
  },
  async scheduled(event: { cron: string }, env: Env) {
    if (event.cron === HOURLY) {
      // Each rule is isolated inside the service; this catches the run itself
      // failing (e.g. the read of the rules), like the per-minute sweeps below.
      try {
        const { rulesRun, created, failed } = await runRecurringAllUsers(getDb())
        console.log(`[cron] recurring: materialized ${created} task(s) from ${rulesRun} due rule(s)`)
        if (failed) console.error(`[cron] recurring: ${failed} rule(s) failed, retrying next hour`)
      } catch (err) {
        console.error('[cron] recurring failed:', err)
      }
      return
    }
    const pushEnv = env as unknown as Record<string, string>
    // Side by side, so one failing doesn't cost the other its minute.
    const [reminders, focus, timers] = await Promise.allSettled([
      sendDueReminders(getDb(), pushEnv),
      sweepDueSessions(getDb(), pushEnv),
      sweepDueTimers(getDb(), pushEnv),
    ])
    if (reminders.status === 'rejected') console.error('[cron] reminders failed:', reminders.reason)
    else if (reminders.value.skipped) console.log(`[cron] reminders: ${reminders.value.skipped}`)
    else if (reminders.value.sent) console.log(`[cron] reminders: sent ${reminders.value.sent} notification(s)`)
    if (focus.status === 'rejected') console.error('[cron] focus failed:', focus.reason)
    else if (focus.value.due) {
      const pushed = focus.value.skipped ?? `sent ${focus.value.sent} notification(s)`
      console.log(`[cron] focus: time up on ${focus.value.due} session(s), ${pushed}`)
    }
    if (timers.status === 'rejected') console.error('[cron] timers failed:', timers.reason)
    else if (timers.value.due) {
      const pushed = timers.value.skipped ?? `sent ${timers.value.sent} notification(s)`
      console.log(`[cron] timers: ${timers.value.due} up, ${pushed}`)
    }
  },
}
