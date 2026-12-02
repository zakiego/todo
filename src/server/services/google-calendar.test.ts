// Google Calendar service: reading the linked account, turning Google's events
// into the app's, and disconnecting. Google is a stubbed fetch.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DB } from '@/db'
import { account, user } from '@/db/schema'
import { GOOGLE_CALENDAR_SCOPE } from '@/lib/google-calendar'
import { freshDb } from './test-db'
import * as svc from './google-calendar'

const U = 'user_gcal'
const T0 = new Date('2026-11-19T00:00:00Z')

function idToken(payload: object): string {
  const b64 = btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `header.${b64}.signature`
}

async function link(db: DB, scope: string, userId = U) {
  await db.insert(account).values({
    id: `acc_${userId}`,
    accountId: 'google-sub-1',
    providerId: 'google',
    userId,
    accessToken: 'enc-access',
    refreshToken: 'enc-refresh',
    idToken: idToken({ email: 'me@gmail.com', sub: 'google-sub-1' }),
    scope,
    createdAt: T0,
    updatedAt: T0,
  })
}

let db: DB
beforeEach(async () => {
  db = freshDb()
  await db.insert(user).values([
    { id: U, name: 'Me', email: 'me@example.com', createdAt: T0, updatedAt: T0 },
    { id: 'other', name: 'Other', email: 'other@example.com', createdAt: T0, updatedAt: T0 },
  ])
})

describe('googleCalendarStatus', () => {
  it('is disconnected with no linked account', async () => {
    expect(await svc.googleCalendarStatus(db, U, true)).toEqual({
      configured: true,
      connected: false,
      needsReconnect: false,
      email: null,
    })
  })

  it('reads the Google address from the ID token', async () => {
    await link(db, `openid,email,profile,${GOOGLE_CALENDAR_SCOPE}`)
    expect(await svc.googleCalendarStatus(db, U, true)).toMatchObject({
      connected: true,
      needsReconnect: false,
      email: 'me@gmail.com',
    })
  })

  it('asks for a reconnect when the grant lacks the calendar scope', async () => {
    await link(db, 'openid,email,profile')
    expect(await svc.googleCalendarStatus(db, U, true)).toMatchObject({ connected: true, needsReconnect: true })
  })

  it("never reads another user's link", async () => {
    await link(db, GOOGLE_CALENDAR_SCOPE, 'other')
    expect((await svc.googleCalendarStatus(db, U, true)).connected).toBe(false)
  })
})

describe('findGoogleAccount', () => {
  it('picks the newest link when a reconnect added a second Google account', async () => {
    await link(db, GOOGLE_CALENDAR_SCOPE)
    await db.insert(account).values({
      id: 'acc_newer',
      accountId: 'google-sub-2',
      providerId: 'google',
      userId: U,
      scope: GOOGLE_CALENDAR_SCOPE,
      createdAt: new Date('2026-11-19T01:00:00Z'),
      updatedAt: new Date('2026-11-19T01:00:00Z'),
    })
    expect((await svc.findGoogleAccount(db, U))?.accountId).toBe('google-sub-2')
  })
})

describe('emailFromIdToken', () => {
  it('is null for anything that is not a JWT with an email', () => {
    expect(svc.emailFromIdToken(null)).toBeNull()
    expect(svc.emailFromIdToken('nope')).toBeNull()
    expect(svc.emailFromIdToken('a.!!!.c')).toBeNull()
    expect(svc.emailFromIdToken(idToken({ sub: 'x' }))).toBeNull()
  })
})

describe('toCalendarEvent', () => {
  const cal = { id: 'primary@x', name: 'Work', color: '#3366ff' }

  it('maps a timed event to instants', () => {
    expect(
      svc.toCalendarEvent(
        {
          id: 'e1',
          summary: ' Standup ',
          start: { dateTime: '2026-11-19T09:30:00+08:00' },
          end: { dateTime: '2026-11-19T09:45:00+08:00' },
          location: 'Room 4B',
          htmlLink: 'https://calendar.google.com/e1',
          hangoutLink: 'https://meet.google.com/abc',
        },
        cal,
      ),
    ).toEqual({
      id: 'primary@x:e1',
      title: 'Standup',
      allDay: false,
      start: '2026-11-19T01:30:00.000Z',
      end: '2026-11-19T01:45:00.000Z',
      location: 'Room 4B',
      url: 'https://calendar.google.com/e1',
      meetUrl: 'https://meet.google.com/abc',
      color: '#3366ff',
      calendar: 'Work',
    })
  })

  it('keeps an all-day event as dates and names an untitled one', () => {
    expect(
      svc.toCalendarEvent({ id: 'e2', start: { date: '2026-11-19' }, end: { date: '2026-11-20' } }, cal),
    ).toMatchObject({ allDay: true, start: '2026-11-19', end: '2026-11-20', title: '(No title)' })
  })

  it('drops cancelled, declined and working-location entries', () => {
    const when = { start: { date: '2026-11-19' }, end: { date: '2026-11-20' } }
    expect(svc.toCalendarEvent({ id: 'a', status: 'cancelled', ...when }, cal)).toBeNull()
    expect(svc.toCalendarEvent({ id: 'b', eventType: 'workingLocation', ...when }, cal)).toBeNull()
    expect(
      svc.toCalendarEvent({ id: 'c', attendees: [{ self: true, responseStatus: 'declined' }], ...when }, cal),
    ).toBeNull()
    // Someone else declining doesn't hide it.
    expect(svc.toCalendarEvent({ id: 'd', attendees: [{ responseStatus: 'declined' }], ...when }, cal)).not.toBeNull()
  })
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('listEvents', () => {
  const range = { timeMin: '2026-11-18T16:00:00.000Z', timeMax: '2026-11-19T16:00:00.000Z' }
  const calendars = {
    items: [
      { id: 'work', summary: 'Work', backgroundColor: '#111', selected: true },
      { id: 'me', summary: 'me@gmail.com', summaryOverride: 'Personal', primary: true, backgroundColor: '#222' },
      { id: 'hidden', summary: 'Hidden', selected: true, hidden: true },
      { id: 'unticked', summary: 'Holidays' },
    ],
  }

  it('reads every shown calendar with the bearer token', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const u = String(url)
      if (u.includes('/calendarList')) return jsonResponse(calendars)
      const id = decodeURIComponent(u.split('/calendars/')[1].split('/events')[0])
      return jsonResponse({
        items: [{ id: `${id}-1`, summary: id, start: { date: '2026-11-19' }, end: { date: '2026-11-20' } }],
      })
    }) as unknown as typeof fetch
    const events = await svc.listEvents(fetchFn, 'tok', range)
    expect(events.map((e) => [e.calendar, e.color])).toEqual(
      expect.arrayContaining([
        ['Work', '#111'],
        ['Personal', '#222'],
      ]),
    )
    expect(events).toHaveLength(2)
    const calls = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls
    expect(calls).toHaveLength(3)
    for (const [, init] of calls) expect((init as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' })
    const eventsUrl = new URL(String(calls[1][0]))
    expect(eventsUrl.searchParams.get('singleEvents')).toBe('true')
    expect(eventsUrl.searchParams.get('timeMin')).toBe(range.timeMin)
  })

  it('leaves out a calendar that fails on its own', async () => {
    const fetchFn = (async (url: string | URL | Request) => {
      const u = String(url)
      if (u.includes('/calendarList')) return jsonResponse(calendars)
      if (u.includes('/calendars/work/')) return jsonResponse({}, 500)
      return jsonResponse({ items: [{ id: 'x', start: { date: '2026-11-19' }, end: { date: '2026-11-20' } }] })
    }) as typeof fetch
    expect(await svc.listEvents(fetchFn, 'tok', range)).toHaveLength(1)
  })

  it('drops one calendar that turns access down, keeping the rest', async () => {
    const fetchFn = (async (url: string | URL | Request) => {
      const u = String(url)
      if (u.includes('/calendarList')) return jsonResponse(calendars)
      if (u.includes('/calendars/work/')) return jsonResponse({ error: { message: 'Forbidden' } }, 403)
      return jsonResponse({ items: [{ id: 'x', start: { date: '2026-11-19' }, end: { date: '2026-11-20' } }] })
    }) as typeof fetch
    expect(await svc.listEvents(fetchFn, 'tok', range)).toHaveLength(1)
  })

  it('treats a rate limit as a passing failure, not a reconnect', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }, 403)) as typeof fetch
    const err = await svc.listEvents(fetchFn, 'tok', range).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(svc.GoogleAuthError)
  })

  it('asks for a reconnect when the calendar list is forbidden', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: { message: 'Request had insufficient authentication scopes.' } }, 403)) as typeof fetch
    await expect(svc.listEvents(fetchFn, 'tok', range)).rejects.toBeInstanceOf(svc.GoogleAuthError)
  })

  it('names a quota or a disabled API as a plain failure', async () => {
    for (const reason of ['dailyLimitExceeded', 'accessNotConfigured']) {
      const fetchFn = (async () => jsonResponse({ error: { errors: [{ reason }] } }, 403)) as typeof fetch
      const err = await svc.listEvents(fetchFn, 'tok', range).catch((e: unknown) => e)
      expect(err).not.toBeInstanceOf(svc.GoogleAuthError)
    }
  })

  it('fails as an auth error when Google turns the token down', async () => {
    const fetchFn = (async () => jsonResponse({ error: 'invalid' }, 401)) as typeof fetch
    await expect(svc.listEvents(fetchFn, 'tok', range)).rejects.toBeInstanceOf(svc.GoogleAuthError)
  })
})

describe('googleTokenEndpointUp', () => {
  it('is up on any answer below 500, down on a 5xx or no answer', async () => {
    expect(await svc.googleTokenEndpointUp((async () => jsonResponse({ error: 'invalid_request' }, 400)) as typeof fetch)).toBe(true)
    expect(await svc.googleTokenEndpointUp((async () => new Response('', { status: 503 })) as typeof fetch)).toBe(false)
    expect(
      await svc.googleTokenEndpointUp((async () => {
        throw new TypeError('offline')
      }) as typeof fetch),
    ).toBe(false)
  })
})

describe('disconnectGoogle', () => {
  it('revokes the grant and deletes only this user’s link', async () => {
    await link(db, GOOGLE_CALENDAR_SCOPE)
    await link(db, GOOGLE_CALENDAR_SCOPE, 'other')
    const fetchFn = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof fetch
    await svc.disconnectGoogle(db, fetchFn, U, 'live-token')
    const [url, init] = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(String(url)).toBe('https://oauth2.googleapis.com/revoke')
    expect(String((init as RequestInit).body)).toBe('token=live-token')
    expect(await svc.findGoogleAccount(db, U)).toBeNull()
    expect(await svc.findGoogleAccount(db, 'other')).not.toBeNull()
  })

  it('still deletes the link when Google is unreachable', async () => {
    await link(db, GOOGLE_CALENDAR_SCOPE)
    const fetchFn = (async () => {
      throw new TypeError('network down')
    }) as typeof fetch
    await svc.disconnectGoogle(db, fetchFn, U, 'live-token')
    expect(await svc.findGoogleAccount(db, U)).toBeNull()
  })
})
