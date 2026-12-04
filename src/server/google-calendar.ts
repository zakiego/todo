// Server functions for Google Calendar. Connecting is the Better Auth client's
// `linkSocial` (Settings), which lands back on /settings; these read the link
// and the day's events, and drop the link.
import { createServerFn } from '@tanstack/react-start'
import { isAPIError } from 'better-auth/api'
import { z } from 'zod'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import { getAuth } from '@/lib/auth'
import { googleOAuthConfig, hasCalendarScope, type GoogleEnv, type GoogleEventsResult } from '@/lib/google-calendar'
import { requireUserId } from './session'
import * as svc from './services/google-calendar'
import { fakeEvents } from './services/google-calendar-fake'

const configured = () => googleOAuthConfig(env as unknown as GoogleEnv) != null
// Development only: GOOGLE_CALENDAR_FAKE=1 (or "worst") stands in for Google.
// Each use is written `import.meta.env.DEV && fake()` inline, so a production
// build sees `false &&` and drops the stand-in.
const fake = (): string | null => (env as unknown as { GOOGLE_CALENDAR_FAKE?: string }).GOOGLE_CALENDAR_FAKE || null

/**
 * A valid access token for the newest link, refreshed by Better Auth when it
 * has expired. Null when the grant is gone (the refresh was turned down while
 * Google is up). Google or the network being down throws instead, so a blip
 * never reads as "reconnect".
 */
// `accountId` is the account row's own id (Better Auth 1.7 picks the row by
// it), not Google's account id.
async function accessToken(userId: string, accountRowId: string): Promise<string | null> {
  try {
    const res = await getAuth().api.getAccessToken({ body: { accountId: accountRowId, userId } })
    return res.accessToken ?? null
  } catch (e) {
    if (!isAPIError(e)) throw e
    if (await svc.googleTokenEndpointUp(fetch)) return null
    throw new Error("Couldn't reach Google.")
  }
}

export const fetchGoogleCalendarStatus = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  if (import.meta.env.DEV && fake()) {
    return { configured: true, connected: true, needsReconnect: false, email: 'you@gmail.com' }
  }
  const linked = await svc.findGoogleAccount(getDb(), userId)
  const status = await svc.googleCalendarStatus(getDb(), userId, configured())
  // A grant revoked from the Google account's side still has its row and its
  // scope here; only a failed token refresh tells. Google out of reach leaves
  // it as connected rather than guessing.
  if (linked && status.configured && !status.needsReconnect) {
    const token = await accessToken(userId, linked.id).catch(() => 'unknown')
    if (token === null) return { ...status, needsReconnect: true }
  }
  return status
})

const instant = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Expected an ISO date-time')

export const fetchGoogleEvents = createServerFn({ method: 'GET' })
  .validator(z.object({ timeMin: instant, timeMax: instant }))
  .handler(async ({ data }): Promise<GoogleEventsResult> => {
    const userId = await requireUserId()
    const stand = import.meta.env.DEV && fake()
    if (stand) return { status: 'ok', events: fakeEvents(data, stand === 'worst') }
    if (!configured()) return { status: 'unconfigured' }
    const linked = await svc.findGoogleAccount(getDb(), userId)
    if (!linked) return { status: 'disconnected' }
    if (!hasCalendarScope(linked.scope)) return { status: 'reconnect' }
    const token = await accessToken(userId, linked.id)
    if (!token) return { status: 'reconnect' }
    try {
      return { status: 'ok', events: await svc.listEvents(fetch, token, data) }
    } catch (e) {
      if (e instanceof svc.GoogleAuthError) return { status: 'reconnect' }
      throw e
    }
  })

export const disconnectGoogleCalendar = createServerFn({ method: 'POST' }).handler(async () => {
  const userId = await requireUserId()
  const linked = await svc.findGoogleAccount(getDb(), userId)
  // Best effort: a token that won't refresh, or Google out of reach, still
  // leaves the link to delete.
  const token = linked ? await accessToken(userId, linked.id).catch(() => null) : null
  return svc.disconnectGoogle(getDb(), fetch, userId, token)
})
