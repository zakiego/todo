// A stand-in Google Calendar for development, so the Today section and the
// Settings card can be worked on without OAuth keys. GOOGLE_CALENDAR_FAKE=1 in
// .dev.vars turns it on (src/server/google-calendar.ts, development builds
// only); GOOGLE_CALENDAR_FAKE=worst gives the worst-case day instead: long
// titles and places, no title, emoji, right-to-left text, a crowded morning.
import type { CalendarEvent } from '@/lib/google-calendar'

type Spec = Partial<CalendarEvent> & { from?: number; to?: number }

const TYPICAL: Spec[] = [
  { title: "Mom's birthday", allDay: true, color: '#e67c73', calendar: 'Family' },
  { title: 'Standup', from: 9, to: 9.25, meetUrl: 'https://meet.google.com/abc-defg-hij' },
  { title: 'Design review', from: 11.5, to: 12.5, location: 'Room 4B' },
  { title: 'Lunch with Alex', from: 13, to: 14, location: 'Corner Cafe', color: '#33b679', calendar: 'Personal' },
  { title: 'Dentist', from: 17.5, to: 18, location: '12 Example Street', color: '#33b679', calendar: 'Personal' },
]

const WORST: Spec[] = [
  { title: 'Company offsite: planning the next three quarters with every team lead and the board', allDay: true },
  { title: '', allDay: true, color: '#e67c73' },
  { title: 'Supercalifragilisticexpialidocious-unbreakable-title-with-no-spaces-at-all-anywhere', from: 0, to: 0.5 },
  { title: '1:1', from: 8, to: 8.5, meetUrl: 'https://meet.google.com/abc' },
  { title: 'Standup 🚀🔥 (daily, do not skip)', from: 8.5, to: 8.75, meetUrl: 'https://meet.google.com/def' },
  { title: 'اجتماع الفريق الأسبوعي لمراجعة الخطة', from: 9, to: 10, location: 'غرفة الاجتماعات الكبرى' },
  {
    title: 'Quarterly business review with the regional sales and finance teams',
    from: 10,
    to: 12,
    location: 'Example Tower, Floor 17, Main Meeting Room, 4200 Long Example Boulevard, Springfield, Example Province',
    meetUrl: 'https://meet.google.com/ghi',
  },
  { title: 'Overlapping call', from: 11, to: 11.5, meetUrl: 'https://meet.google.com/jkl' },
  // On whenever you look, so a live row with Join is always on screen.
  {
    title: 'Hackathon war room for the payments migration (drop in any time, camera optional)',
    from: 0.75,
    to: 23.75,
    location: 'Online',
    meetUrl: 'https://meet.google.com/mno',
  },
  { title: 'Flight to Springfield', from: 22, to: 26, location: 'AAA → BBB' },
]

export function fakeEvents(range: { timeMin: string }, worst: boolean): CalendarEvent[] {
  const midnight = Date.parse(range.timeMin)
  // The device's date: its midnight plus 12 hours is still that date in UTC for
  // any timezone within 12 hours of it, which is plenty for a fake.
  const iso = (ms: number) => new Date(ms + 12 * 3_600_000).toISOString().slice(0, 10)
  const today = iso(midnight)
  const tomorrow = iso(midnight + 86_400_000)
  return (worst ? WORST : TYPICAL).map((s, i) => ({
    id: `fake:${i}`,
    title: s.title || '(No title)',
    allDay: !!s.allDay,
    start: s.allDay ? today : new Date(midnight + (s.from ?? 0) * 3_600_000).toISOString(),
    end: s.allDay ? tomorrow : new Date(midnight + (s.to ?? 1) * 3_600_000).toISOString(),
    location: s.location ?? null,
    url: 'https://calendar.google.com/calendar/r',
    meetUrl: s.meetUrl ?? null,
    color: s.color ?? '#4285f4',
    calendar: s.calendar ?? 'Work',
  }))
}
