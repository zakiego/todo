// Pure date helpers over "YYYY-MM-DD" strings and local Date. A to-do app thinks
// in the user's local calendar day, so "today" is computed client-side from the
// local clock (the server accepts explicit date strings for agenda/MCP queries).

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function todayISO(now: Date = new Date()): string {
  return toISODate(now)
}

/** Whether `tz` is a valid IANA timezone name (per this runtime's ICU data). */
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Today's calendar date in an IANA timezone ("YYYY-MM-DD", en-CA formats ISO-style). */
export function todayInTimezone(tz: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** Parse "YYYY-MM-DD" to a local-midnight Date. */
export function fromISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

export function addDays(iso: string, n: number): string {
  const d = fromISODate(iso)
  d.setDate(d.getDate() + n)
  return toISODate(d)
}

/** Whole-day difference b - a (both "YYYY-MM-DD"). */
export function diffDays(a: string, b: string): number {
  const ms = fromISODate(b).getTime() - fromISODate(a).getTime()
  return Math.round(ms / 86_400_000)
}

/** Monday of the week containing `iso`. Weeks run Monday to Sunday, like the calendar grid. */
export function startOfWeek(iso: string): string {
  const d = fromISODate(iso)
  return addDays(iso, -((d.getDay() + 6) % 7))
}

/** Whether "YYYY-MM-DD" names a day the calendar has: not 2026-02-31. */
export function isRealDate(iso: string): boolean {
  return toISODate(fromISODate(iso)) === iso
}

const yearOf = (iso: string) => iso.slice(0, 4)

/** "Sun, Jul 27", with the year when it isn't this year's: "Tue, Oct 31, 2023". */
export function formatDayShort(iso: string, today: string = todayISO()): string {
  const d = fromISODate(iso)
  const day = `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`
  return yearOf(iso) === yearOf(today) ? day : `${day}, ${yearOf(iso)}`
}

/** "27 July 2026" */
export function formatDayFull(iso: string): string {
  const d = fromISODate(iso)
  return `${d.getDate()} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`
}

/** A friendly label relative to today: Today / Tomorrow / Yesterday / weekday / date. */
export function relativeDayLabel(iso: string, today: string = todayISO()): string {
  const delta = diffDays(today, iso)
  if (delta === 0) return 'Today'
  if (delta === 1) return 'Tomorrow'
  if (delta === -1) return 'Yesterday'
  const d = fromISODate(iso)
  if (delta > 1 && delta < 7) return WEEKDAYS_LONG[d.getDay()]
  return formatDayShort(iso, today)
}

/**
 * The days of the week starting on `monday`: "Sep 21–27", or "Sep 28–Oct 4"
 * across two months. A week wholly outside this year says which: "Oct 9–15, 2023".
 */
export function formatWeekRange(monday: string, today: string = todayISO()): string {
  const sunday = addDays(monday, 6)
  const start = fromISODate(monday)
  const end = fromISODate(sunday)
  const from = `${MONTHS[start.getMonth()]} ${start.getDate()}`
  const range =
    start.getMonth() === end.getMonth()
      ? `${from}–${end.getDate()}`
      : `${from}–${MONTHS[end.getMonth()]} ${end.getDate()}`
  const thisYear = yearOf(monday) === yearOf(today) || yearOf(sunday) === yearOf(today)
  return thisYear ? range : `${range}, ${yearOf(sunday)}`
}

/** A planned week relative to this one: This week / Next week / In 2 weeks / Last week / Week of Oct 12. */
export function relativeWeekLabel(monday: string, today: string = todayISO()): string {
  const weeks = diffDays(startOfWeek(today), startOfWeek(monday)) / 7
  if (weeks === 0) return 'This week'
  if (weeks === 1) return 'Next week'
  if (weeks === 2) return 'In 2 weeks'
  if (weeks === -1) return 'Last week'
  const d = fromISODate(monday)
  const week = `Week of ${MONTHS[d.getMonth()]} ${d.getDate()}`
  return yearOf(monday) === yearOf(today) ? week : `${week}, ${yearOf(monday)}`
}

/** Convert "HH:MM" (24h) to a display like "9:41 AM". */
export function formatTime(time: string | null): string | null {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h)) return time
  const period = h < 12 ? 'AM' : 'PM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m ?? 0).padStart(2, '0')} ${period}`
}

/** Split "HH:MM" into its hour (0–23) and minute. Null when it isn't a time. */
export function parseTime(time: string | null | undefined): { hour: number; minute: number } | null {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  if (!Number.isInteger(h) || h < 0 || h > 23) return null
  return { hour: h, minute: Number.isInteger(m) ? m : 0 }
}

/** Build "HH:MM" from a 12-hour dial reading (hour 1–12 plus AM/PM). */
export function toTime24(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  const hour = (hour12 % 12) + (period === 'PM' ? 12 : 0)
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export interface QuickTime {
  key: string
  label: string
  /** "HH:MM" */
  time: string
}

/** The time shortcuts the time picker offers, morning through night. */
export const QUICK_TIMES: QuickTime[] = [
  { key: 'morning', label: 'Morning', time: '09:00' },
  { key: 'noon', label: 'Noon', time: '12:00' },
  { key: 'afternoon', label: 'Afternoon', time: '15:00' },
  { key: 'evening', label: 'Evening', time: '18:00' },
  { key: 'night', label: 'Night', time: '21:00' },
]

/** The weekday of a date ("Mon"), for a date chip's second line. */
export function weekdayShort(iso: string): string {
  return WEEKDAYS[fromISODate(iso).getDay()]
}

/**
 * The coming Saturday, or today, if it's already the weekend. "This weekend"
 * on a Sunday means today, not six days away.
 */
export function thisWeekend(today: string = todayISO()): string {
  const day = fromISODate(today).getDay()
  if (day === 6 || day === 0) return today
  return addDays(today, 6 - day)
}

/** Next Monday, the start of next week, not seven days from now. */
export function nextWeek(today: string = todayISO()): string {
  const day = fromISODate(today).getDay()
  return addDays(today, day === 0 ? 1 : 8 - day)
}

export interface QuickDate {
  key: string
  label: string
  /** The weekday it lands on. */
  weekday: string
  iso: string
}

/**
 * The day shortcuts every picker offers, in one place: the row of chips in the
 * phone's action sheet, the desktop menu's Date submenu, and the date picker.
 * Anything further out is a whole week, which each picker adds after these.
 */
export function quickDates(today: string = todayISO()): QuickDate[] {
  const tomorrow = addDays(today, 1)
  return [
    { key: 'today', label: 'Today', weekday: weekdayShort(today), iso: today },
    { key: 'tomorrow', label: 'Tomorrow', weekday: weekdayShort(tomorrow), iso: tomorrow },
  ]
}

export type DueBucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'nextWeek' | 'later' | 'none'

export const BUCKET_ORDER: DueBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'nextWeek', 'later', 'none']

export const BUCKET_LABEL: Record<DueBucket, string> = {
  overdue: 'Overdue',
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: 'This week',
  nextWeek: 'Next week',
  later: 'Later',
  none: 'Someday',
}

/**
 * Which agenda section a task's schedule falls into, relative to today. A dated
 * task is Today or Tomorrow first, then goes by its calendar week. A task planned
 * for a whole week only ever goes by the week, so it's never Today, and it turns
 * overdue once its week has ended.
 */
export function bucketFor(
  due: { dueDate: string | null; dueWeek: string | null },
  today: string = todayISO(),
): DueBucket {
  if (due.dueDate) {
    const delta = diffDays(today, due.dueDate)
    if (delta < 0) return 'overdue'
    if (delta === 0) return 'today'
    if (delta === 1) return 'tomorrow'
  }
  const day = due.dueDate ?? due.dueWeek
  if (!day) return 'none'
  const week = startOfWeek(day)
  const thisWeek = startOfWeek(today)
  if (week < thisWeek) return 'overdue'
  if (week === thisWeek) return 'week'
  if (week === addDays(thisWeek, 7)) return 'nextWeek'
  return 'later'
}

export interface MonthCell {
  iso: string
  day: number
  inMonth: boolean
  isToday: boolean
}

/**
 * A month's grid (Mon-first) of whole weeks, four to six rows. It runs to the
 * week the month ends in and stops there: a trailing row of nothing but the
 * next month costs a row of height and holds no day you came for.
 */
export function monthGrid(year: number, month: number, today: string = todayISO()): MonthCell[] {
  const first = new Date(year, month, 1)
  // Mon-first offset: JS getDay() is Sun=0.
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year, month, 1 - lead)
  const days = new Date(year, month + 1, 0).getDate()
  const cells: MonthCell[] = []
  for (let i = 0, end = Math.ceil((lead + days) / 7) * 7; i < end; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const iso = toISODate(d)
    cells.push({ iso, day: d.getDate(), inMonth: d.getMonth() === month, isToday: iso === today })
  }
  return cells
}

export function monthName(month: number): string {
  return MONTHS_LONG[month]
}

export const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
