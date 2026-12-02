// Google Calendar: the linked account's state, the day's events, and
// disconnecting. The OAuth dance itself is Better Auth's (`linkSocial`, the
// Google provider in src/lib/auth.ts); this works on the `account` row it
// leaves behind and on an access token handed in, so it never touches
// `cloudflare:workers` and the tests can run it against an in-memory DB with a
// stubbed fetch.
import { and, desc, eq } from 'drizzle-orm'
import type { DB } from '@/db'
import { account } from '@/db/schema'
import { hasCalendarScope, type CalendarEvent, type GoogleCalendarStatus } from '@/lib/google-calendar'

export const GOOGLE_PROVIDER = 'google'
const API = 'https://www.googleapis.com/calendar/v3'
/** Enough for anyone's day; more calendars than this are left out. */
const MAX_CALENDARS = 15

type Fetch = typeof fetch

export type LinkedGoogleAccount = { id: string; accountId: string; scope: string | null; idToken: string | null }

export async function findGoogleAccount(db: DB, userId: string): Promise<LinkedGoogleAccount | null> {
  const [row] = await db
    .select({ id: account.id, accountId: account.accountId, scope: account.scope, idToken: account.idToken })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, GOOGLE_PROVIDER)))
    // Reconnecting with another Google account adds a second row; the newest
    // link is the one in use.
    .orderBy(desc(account.updatedAt))
    .limit(1)
  return row ?? null
}

/** The address on the Google account, read from the ID token Google signed at link time. */
export function emailFromIdToken(idToken: string | null): string | null {
  const payload = idToken?.split('.')[1]
  if (!payload) return null
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    const email = (JSON.parse(json) as { email?: unknown }).email
    return typeof email === 'string' ? email : null
  } catch {
    return null
  }
}

export async function googleCalendarStatus(
  db: DB,
  userId: string,
  configured: boolean,
): Promise<GoogleCalendarStatus> {
  const linked = await findGoogleAccount(db, userId)
  return {
    configured,
    connected: !!linked,
    needsReconnect: !!linked && !hasCalendarScope(linked.scope),
    email: emailFromIdToken(linked?.idToken ?? null),
  }
}

/** Google said the token is no good, or the grant lacks the calendar: linking again fixes it. */
export class GoogleAuthError extends Error {
  constructor(message = 'Google Calendar needs reconnecting.') {
    super(message)
    this.name = 'GoogleAuthError'
  }
}

/** A 401 is a dead token; a 403 counts only when it's about the grant's scopes. */
async function isAuthFailure(res: Response): Promise<boolean> {
  if (res.status === 401) return true
  if (res.status !== 403) return false
  // Only a grant without the calendar is fixed by linking again. Rate limits,
  // quotas and an API not enabled on the server's project aren't.
  const body = await res.text().catch(() => '')
  return /insufficient ?permission|scope_insufficient|insufficient authentication scopes/i.test(body)
}

/**
 * Whether Google's token endpoint answers at all. Better Auth hides why a
 * refresh failed, so after one fails this tells a revoked grant (Google up, so
 * the refresh token was turned down) from Google or the network being down.
 * An empty POST costs one quick 400.
 */
export async function googleTokenEndpointUp(fetchFn: Fetch): Promise<boolean> {
  try {
    const res = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    })
    return res.status < 500
  } catch {
    return false
  }
}

async function getJson<T>(fetchFn: Fetch, url: string, token: string): Promise<T> {
  const res = await fetchFn(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
  if (await isAuthFailure(res)) throw new GoogleAuthError()
  if (!res.ok) throw new Error(`Google Calendar answered ${res.status}.`)
  return (await res.json()) as T
}

/** For one calendar's events: only a dead token fails the day; a 403 there is that calendar alone. */
async function getCalendarJson<T>(fetchFn: Fetch, url: string, token: string): Promise<T> {
  const res = await fetchFn(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
  if (res.status === 401) throw new GoogleAuthError()
  if (!res.ok) throw new Error(`Google Calendar answered ${res.status}.`)
  return (await res.json()) as T
}

type RawCalendar = {
  id: string
  summary?: string
  summaryOverride?: string
  backgroundColor?: string
  selected?: boolean
  primary?: boolean
  hidden?: boolean
}

type RawWhen = { date?: string; dateTime?: string }

export type RawEvent = {
  id: string
  status?: string
  summary?: string
  start?: RawWhen
  end?: RawWhen
  location?: string
  htmlLink?: string
  hangoutLink?: string
  eventType?: string
  attendees?: { self?: boolean; responseStatus?: string }[]
}

/**
 * Google's event as the app's, or null for one that shouldn't show: cancelled,
 * declined, or a working-location marker (Google's own UI shows those apart
 * from events too).
 */
export function toCalendarEvent(raw: RawEvent, calendar: { id: string; name: string; color: string | null }): CalendarEvent | null {
  if (raw.status === 'cancelled' || raw.eventType === 'workingLocation') return null
  if (raw.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return null
  const allDay = !!raw.start?.date
  const start = raw.start?.date ?? raw.start?.dateTime
  const end = raw.end?.date ?? raw.end?.dateTime ?? start
  if (!start || !end) return null
  return {
    // An event shared between two of your calendars comes back from both, so
    // the id is per calendar to keep the list's keys unique.
    id: `${calendar.id}:${raw.id}`,
    title: raw.summary?.trim() || '(No title)',
    allDay,
    start: allDay ? start : new Date(start).toISOString(),
    end: allDay ? end : new Date(end).toISOString(),
    location: raw.location?.trim() || null,
    url: raw.htmlLink ?? null,
    meetUrl: raw.hangoutLink ?? null,
    color: calendar.color,
    calendar: calendar.name,
  }
}

/**
 * Every event between `timeMin` and `timeMax` on the calendars shown in
 * Google Calendar itself (the ones ticked in its sidebar), one request per
 * calendar, side by side. A calendar that fails on its own is left out rather
 * than failing the day; an auth failure fails the whole read.
 */
export async function listEvents(
  fetchFn: Fetch,
  token: string,
  range: { timeMin: string; timeMax: string },
): Promise<CalendarEvent[]> {
  const list = await getJson<{ items?: RawCalendar[] }>(
    fetchFn,
    `${API}/users/me/calendarList?minAccessRole=reader&fields=items(id,summary,summaryOverride,backgroundColor,selected,primary,hidden)`,
    token,
  )
  const calendars = (list.items ?? [])
    .filter((c) => !c.hidden && (c.selected || c.primary))
    .sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
    .slice(0, MAX_CALENDARS)

  const params = new URLSearchParams({
    timeMin: range.timeMin,
    timeMax: range.timeMax,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '100',
    fields: 'items(id,status,summary,start,end,location,htmlLink,hangoutLink,eventType,attendees(self,responseStatus))',
  })
  const results = await Promise.allSettled(
    calendars.map(async (c) => {
      const data = await getCalendarJson<{ items?: RawEvent[] }>(
        fetchFn,
        `${API}/calendars/${encodeURIComponent(c.id)}/events?${params}`,
        token,
      )
      const meta = { id: c.id, name: c.summaryOverride || c.summary || c.id, color: c.backgroundColor ?? null }
      return (data.items ?? []).flatMap((raw) => toCalendarEvent(raw, meta) ?? [])
    }),
  )
  const failedAuth = results.find((r) => r.status === 'rejected' && r.reason instanceof GoogleAuthError)
  if (failedAuth) throw (failedAuth as PromiseRejectedResult).reason
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
}

/**
 * Forget the Google account: ask Google to revoke the grant (best effort, so a
 * token Google already dropped doesn't block it), then delete the linked row.
 */
export async function disconnectGoogle(
  db: DB,
  fetchFn: Fetch,
  userId: string,
  token: string | null,
): Promise<{ ok: true }> {
  if (token) {
    try {
      await fetchFn('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      })
    } catch {
      // Unreachable or already revoked: the row still goes.
    }
  }
  await db.delete(account).where(and(eq(account.userId, userId), eq(account.providerId, GOOGLE_PROVIDER)))
  return { ok: true }
}
