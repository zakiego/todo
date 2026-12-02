import { describe, expect, it } from 'vitest'
import {
  endLabel,
  eventPhase,
  eventsOnDay,
  googleOAuthConfig,
  hasCalendarScope,
  startLabel,
  GOOGLE_CALENDAR_SCOPE,
  type CalendarEvent,
} from './google-calendar'

// Local wall-clock instants, so the tests read the same in any timezone.
const at = (day: string, time: string) => new Date(`${day}T${time}:00`).toISOString()

function ev(over: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: over.title ?? 'e',
    title: 'Event',
    allDay: false,
    start: at('2026-11-19', '09:00'),
    end: at('2026-11-19', '10:00'),
    location: null,
    url: null,
    meetUrl: null,
    color: null,
    calendar: 'Work',
    ...over,
  }
}

const DAY = '2026-11-19'

describe('googleOAuthConfig', () => {
  it('needs both keys', () => {
    expect(googleOAuthConfig({})).toBeNull()
    expect(googleOAuthConfig({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: ' ' })).toBeNull()
    expect(googleOAuthConfig({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' })).toEqual({
      clientId: 'id',
      clientSecret: 's',
    })
  })
})

describe('hasCalendarScope', () => {
  it('reads comma- or space-separated scopes', () => {
    expect(hasCalendarScope(`openid,${GOOGLE_CALENDAR_SCOPE}`)).toBe(true)
    expect(hasCalendarScope(`openid ${GOOGLE_CALENDAR_SCOPE}`)).toBe(true)
    expect(hasCalendarScope('openid,email')).toBe(false)
    expect(hasCalendarScope(null)).toBe(false)
  })
})

describe('eventsOnDay', () => {
  it('keeps the day only, all-day events first, then by start', () => {
    const events = [
      ev({ title: 'Lunch', start: at(DAY, '12:00'), end: at(DAY, '13:00') }),
      ev({ title: 'Standup', start: at(DAY, '09:00'), end: at(DAY, '09:15') }),
      ev({ title: 'Trip', allDay: true, start: '2026-11-18', end: '2026-11-21' }),
      ev({ title: 'Yesterday', allDay: true, start: '2026-11-18', end: '2026-11-19' }),
      ev({ title: 'Tomorrow', start: at('2026-11-20', '09:00'), end: at('2026-11-20', '10:00') }),
      ev({ title: 'Overnight', start: at('2026-11-18', '23:00'), end: at(DAY, '01:00') }),
    ]
    expect(eventsOnDay(events, DAY).map((e) => e.title)).toEqual(['Trip', 'Overnight', 'Standup', 'Lunch'])
  })
})

describe('labels and phase', () => {
  it('reads past, now and next against the clock', () => {
    const e = ev({ start: at(DAY, '09:00'), end: at(DAY, '10:00') })
    expect(eventPhase(e, Date.parse(at(DAY, '08:59')))).toBe('next')
    expect(eventPhase(e, Date.parse(at(DAY, '09:30')))).toBe('now')
    expect(eventPhase(e, Date.parse(at(DAY, '10:00')))).toBe('past')
    expect(eventPhase(ev({ allDay: true, start: DAY, end: '2026-11-20' }), 0)).toBe('now')
  })

  it('labels the start and end', () => {
    const e = ev({ start: at(DAY, '09:30'), end: at(DAY, '10:00') })
    expect(startLabel(e, DAY)).toBe('9:30 AM')
    expect(endLabel(e, DAY)).toBe('Until 10:00 AM')
    const overnight = ev({ start: at('2026-11-18', '23:00'), end: at('2026-11-20', '01:00') })
    expect(startLabel(overnight, DAY)).toBe('Earlier')
    expect(endLabel(overnight, DAY)).toBe('Until tomorrow')
    const allDay = ev({ allDay: true, start: DAY, end: '2026-11-20' })
    expect(startLabel(allDay, DAY)).toBe('All day')
    expect(endLabel(allDay, DAY)).toBeNull()
  })
})
