// Google Calendar, shared by the server (auth config, the events fetch) and the
// client (the Today section, Settings). Read-only: Todo shows the day's events
// next to its tasks and never writes to the calendar.
import { addDays, formatTime } from '@/lib/date'

export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'

export type GoogleEnv = { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }

/** Both OAuth keys, or null while either is missing (the feature stays off). */
export function googleOAuthConfig(env: GoogleEnv): { clientId: string; clientSecret: string } | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim()
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** Whether a stored grant (Better Auth joins scopes with commas) covers the calendar. */
export function hasCalendarScope(scope: string | null | undefined): boolean {
  return !!scope && scope.split(/[,\s]+/).includes(GOOGLE_CALENDAR_SCOPE)
}

/**
 * One event as the app sees it. An all-day event carries calendar dates
 * ("YYYY-MM-DD", `end` exclusive, the way Google sends them); a timed one
 * carries ISO instants, shown in the device's own timezone.
 */
export type CalendarEvent = {
  id: string
  title: string
  allDay: boolean
  start: string
  end: string
  location: string | null
  url: string | null
  meetUrl: string | null
  color: string | null
  calendar: string
}

export type GoogleCalendarStatus = {
  configured: boolean
  connected: boolean
  /** Connected, but the grant is missing the calendar scope or was revoked. */
  needsReconnect: boolean
  email: string | null
}

export type GoogleEventsResult =
  | { status: 'unconfigured' }
  | { status: 'disconnected' }
  | { status: 'reconnect' }
  | { status: 'ok'; events: CalendarEvent[] }

/** The device's local day as the instants Google's events.list takes. */
export function dayRange(day: string): { timeMin: string; timeMax: string } {
  const [y, m, d] = day.split('-').map(Number)
  const [ny, nm, nd] = addDays(day, 1).split('-').map(Number)
  return {
    timeMin: new Date(y, m - 1, d).toISOString(),
    timeMax: new Date(ny, nm - 1, nd).toISOString(),
  }
}

/**
 * The events that fall on `day`, all-day ones first, then by start. Google
 * picks all-day events by the calendar's timezone, so one can come back for the
 * day next to this one when the device is elsewhere; this keeps only the day's.
 */
export function eventsOnDay(events: CalendarEvent[], day: string): CalendarEvent[] {
  const { timeMin, timeMax } = dayRange(day)
  const from = Date.parse(timeMin)
  const to = Date.parse(timeMax)
  return events
    .filter((e) =>
      e.allDay ? e.start <= day && day < e.end : Date.parse(e.start) < to && Date.parse(e.end) > from,
    )
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
      if (a.allDay) return a.title.localeCompare(b.title)
      return Date.parse(a.start) - Date.parse(b.start) || Date.parse(a.end) - Date.parse(b.end)
    })
}

export type EventPhase = 'past' | 'now' | 'next'

/** Where an event sits against `now`. An all-day event is on all day. */
export function eventPhase(e: CalendarEvent, now: number): EventPhase {
  if (e.allDay) return 'now'
  if (Date.parse(e.end) <= now) return 'past'
  return Date.parse(e.start) <= now ? 'now' : 'next'
}

function clock(iso: string): string {
  const d = new Date(iso)
  return formatTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`) ?? ''
}

/** "9:30 AM", or "All day". An event that began before today says when it began on its own day. */
export function startLabel(e: CalendarEvent, day: string): string {
  if (e.allDay) return 'All day'
  const { timeMin } = dayRange(day)
  return Date.parse(e.start) < Date.parse(timeMin) ? 'Earlier' : clock(e.start)
}

/** "Until 10:00 AM", for the second line. Null for an all-day event. */
export function endLabel(e: CalendarEvent, day: string): string | null {
  if (e.allDay) return null
  const { timeMax } = dayRange(day)
  return Date.parse(e.end) > Date.parse(timeMax) ? 'Until tomorrow' : `Until ${clock(e.end)}`
}

// ---- Local copy ----
// The last answer, kept on the device so Today paints the events on the first
// frame instead of pushing the task list down once they arrive. Each fetch
// covers the day and the next, so the first open of a new day has its events
// too. Kept per account, and cleared on sign-out with the rest of the local data.

const CACHE_KEY = 'todo:gcal'

/** The instants one fetch asks for: the day and the one after it. */
export function fetchRange(day: string): { timeMin: string; timeMax: string } {
  return { timeMin: dayRange(day).timeMin, timeMax: dayRange(addDays(day, 1)).timeMax }
}

export function readCachedEvents(day: string, userId: string): GoogleEventsResult | undefined {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return undefined
    const cached = JSON.parse(raw) as { userId: string; day: string; result: GoogleEventsResult }
    if (cached.userId !== userId) return undefined
    return cached.day === day || addDays(cached.day, 1) === day ? cached.result : undefined
  } catch {
    return undefined
  }
}

export function writeCachedEvents(day: string, userId: string, result: GoogleEventsResult): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ userId, day, result }))
  } catch {
    // Storage full or blocked: the next visit just waits for the fetch.
  }
}

export function forgetCachedEvents(): void {
  try {
    localStorage.removeItem(CACHE_KEY)
  } catch {
    // Nothing to clear.
  }
}
