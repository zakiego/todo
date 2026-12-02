// Reads a task's title as you type it: "Call mom tomorrow 7pm #family !high
// @Home" sets the date, time, tag, priority and project, and the words that did
// it come out of the title. Hand-rolled rather than chrono-node, which is an
// order of magnitude bigger than this whole app's client bundle and speaks no
// Indonesian.
//
// Everything is a pure function of (text, today, projects), so the editor can
// re-run it on every keystroke and show what it found as chips. Tapping a chip
// puts its key in `ignore`, which drops that match and leaves the words alone.
import { addDays, fromISODate, isRealDate, nextWeek, thisWeekend, toISODate, todayISO } from './date'
import type { Priority } from './types'

export type TokenType = 'date' | 'time' | 'tag' | 'priority' | 'project'

export interface ParsedToken {
  type: TokenType
  /** Stable across edits, so a dismissed match stays dismissed: "date:tomorrow". */
  key: string
  /** The words this matched, as typed. */
  text: string
  start: number
  end: number
  /** What it resolved to, for the chip: "Tomorrow", "7:00 PM", "Work". */
  label: string
  /** An ISO date, "HH:MM", a tag, a priority, or a project id (null = Inbox). */
  value: string | null
}

export interface QuickParse {
  /** The title with every matched phrase taken out. */
  title: string
  tokens: ParsedToken[]
  dueDate: string | null
  dueTime: string | null
  priority: Priority | null
  tags: string[]
  /** Set only when an @project matched; `projectId` is null for the Inbox. */
  project: { id: string | null; name: string } | null
}

export interface ParseOptions {
  today?: string
  projects?: { id: string; name: string }[]
  /** Token keys the user dismissed. */
  ignore?: readonly string[]
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, minggu: 0, ahad: 0,
  monday: 1, mon: 1, senin: 1,
  tuesday: 2, tue: 2, tues: 2, selasa: 2,
  wednesday: 3, wed: 3, rabu: 3,
  thursday: 4, thu: 4, thurs: 4, kamis: 4,
  friday: 5, fri: 5, jumat: 5, "jum'at": 5,
  saturday: 6, sat: 6, sabtu: 6,
}

const MONTHS: Record<string, number> = {
  january: 0, jan: 0, januari: 0,
  february: 1, feb: 1, februari: 1,
  march: 2, mar: 2, maret: 2,
  april: 3, apr: 3,
  may: 4, mei: 4,
  june: 5, jun: 5, juni: 5,
  july: 6, jul: 6, juli: 6,
  august: 7, aug: 7, agustus: 7, agu: 7, ags: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9, okt: 9, oktober: 9,
  november: 10, nov: 10,
  december: 11, dec: 11, des: 11, desember: 11,
}

// Words that pin a time of day when no clock time is given, and that shift a
// bare hour ("jam 7 malam" is 19:00, "7 pagi" is 07:00).
const DAY_PARTS: Record<string, { hour: number; shift: 'am' | 'pm' | 'noon' }> = {
  morning: { hour: 8, shift: 'am' },
  pagi: { hour: 8, shift: 'am' },
  afternoon: { hour: 13, shift: 'pm' },
  siang: { hour: 13, shift: 'noon' },
  sore: { hour: 17, shift: 'pm' },
  evening: { hour: 17, shift: 'pm' },
  night: { hour: 19, shift: 'pm' },
  malam: { hour: 19, shift: 'pm' },
  tonight: { hour: 19, shift: 'pm' },
}

const PRIORITIES: Record<string, Priority> = {
  high: 'high', h: 'high', '1': 'high', urgent: 'high', tinggi: 'high',
  medium: 'medium', med: 'medium', m: 'medium', '2': 'medium', sedang: 'medium',
  low: 'low', l: 'low', '3': 'low', rendah: 'low',
}

const PRIORITY_LABEL: Record<Priority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
}

const WORD = '[A-Za-zÀ-ÿ0-9_]'

/** The next date on or after `from` that falls on `weekday`. */
function onOrAfter(from: string, weekday: number): string {
  const delta = (weekday - fromISODate(from).getDay() + 7) % 7
  return addDays(from, delta)
}

function formatTimeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const period = h < 12 ? 'AM' : 'PM'
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${period}`
}

function dateLabel(iso: string, today: string): string {
  const days = Math.round((fromISODate(iso).getTime() - fromISODate(today).getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  const d = fromISODate(iso)
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
  return days > 1 && days < 7 ? weekday : `${weekday}, ${month} ${d.getDate()}`
}

function shiftHour(hour: number, shift: 'am' | 'pm' | 'noon'): number {
  if (shift === 'am') return hour === 12 ? 0 : hour
  if (shift === 'noon') return hour < 11 ? hour + 12 : hour
  return hour < 12 ? hour + 12 : hour
}

interface Raw {
  type: TokenType
  start: number
  end: number
  text: string
  label: string
  value: string | null
  /** Extra time carried by a date phrase ("tonight", "besok malam"). */
  impliedTime?: string
  key?: string
}

function scan(text: string, pattern: RegExp, build: (m: RegExpExecArray) => Raw | null): Raw[] {
  const out: Raw[] = []
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const raw = build(m)
    if (raw) out.push(raw)
    if (m.index === re.lastIndex) re.lastIndex++
  }
  return out
}

export function quickParse(input: string, options: ParseOptions = {}): QuickParse {
  const today = options.today ?? todayISO()
  const projects = options.projects ?? []
  const ignore = new Set(options.ignore ?? [])
  const raws: Raw[] = []

  // ---- Tags: #family ----
  // Only after a space, and with a letter in it: "PR #84" and "docs#setup" keep
  // their words.
  raws.push(
    ...scan(input, new RegExp(`(?<=^|\\s)#((?=${WORD}*\\p{L})${WORD}+)`, 'giu'), (m) => ({
      type: 'tag',
      start: m.index,
      end: m.index + m[0].length,
      text: m[0],
      label: `#${m[1]}`,
      value: m[1],
    })),
  )

  // ---- Priority: !high, !1, p2 ----
  raws.push(
    ...scan(input, /(?:^|\s)(!([A-Za-z]+|[123])|p([123]))(?=\s|$)/gi, (m) => {
      const word = (m[2] ?? m[3] ?? '').toLowerCase()
      const priority = PRIORITIES[word]
      if (!priority) return null
      const start = m.index + m[0].indexOf(m[1])
      return {
        type: 'priority',
        start,
        end: start + m[1].length,
        text: m[1],
        label: PRIORITY_LABEL[priority],
        value: priority,
      }
    }),
  )

  // ---- Project: @Work, @Side project (longest name wins) ----
  raws.push(
    ...scan(input, /@(\S[^@#!]*)/g, (m) => {
      const after = m[1]
      const candidates = [
        ...projects.map((p) => ({ id: p.id as string | null, name: p.name })),
        { id: null, name: 'Inbox' },
      ]
        .filter((p) => after.toLowerCase().startsWith(p.name.toLowerCase()))
        .sort((a, b) => b.name.length - a.name.length)
      // The name has to end on a word boundary, so "@Homer" isn't "@Home".
      const hit = candidates.find((p) => !/[A-Za-z0-9_]/.test(after.charAt(p.name.length)))
      if (!hit) return null
      return {
        type: 'project',
        start: m.index,
        end: m.index + 1 + hit.name.length,
        text: `@${after.slice(0, hit.name.length)}`,
        label: hit.name,
        value: hit.id,
        key: `project:${hit.name.toLowerCase()}`,
      }
    }),
  )

  // ---- Dates ----
  const dayNames = Object.keys(WEEKDAYS).join('|')
  const monthNames = Object.keys(MONTHS).join('|')
  const dateAt = (start: number, end: number, text: string, iso: string, impliedTime?: string): Raw => ({
    type: 'date',
    start,
    end,
    text,
    label: dateLabel(iso, today),
    value: iso,
    impliedTime,
  })

  const datePatterns: Array<[RegExp, (m: RegExpExecArray) => Raw | null]> = [
    // Fixed phrases, longest first so "next week" beats "week".
    [
      /\b(hari ini|today|besok pagi|besok malam|besok|tomorrow morning|tomorrow night|tomorrow|lusa|day after tomorrow|tonight|nanti malam|malam ini|this weekend|akhir pekan|weekend|next week|minggu depan|pekan depan|next month|bulan depan)\b/gi,
      (m) => {
        const phrase = m[0].toLowerCase()
        const at = (iso: string, time?: string) => dateAt(m.index, m.index + m[0].length, m[0], iso, time)
        switch (phrase) {
          case 'hari ini':
          case 'today':
            return at(today)
          case 'besok':
          case 'tomorrow':
            return at(addDays(today, 1))
          case 'besok pagi':
          case 'tomorrow morning':
            return at(addDays(today, 1), '08:00')
          case 'besok malam':
          case 'tomorrow night':
            return at(addDays(today, 1), '19:00')
          case 'lusa':
          case 'day after tomorrow':
            return at(addDays(today, 2))
          case 'tonight':
          case 'nanti malam':
          case 'malam ini':
            return at(today, '19:00')
          case 'this weekend':
          case 'akhir pekan':
          case 'weekend':
            return at(thisWeekend(today))
          case 'next week':
          case 'minggu depan':
          case 'pekan depan':
            return at(nextWeek(today))
          case 'next month':
          case 'bulan depan': {
            // The same day next month, or that month's last day when it's
            // shorter: Jan 31 goes to Feb 28, not Mar 3.
            const d = fromISODate(today)
            const lastDay = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate()
            return at(toISODate(new Date(d.getFullYear(), d.getMonth() + 1, Math.min(d.getDate(), lastDay))))
          }
          default:
            return null
        }
      },
    ],
    // "next friday" / "jumat depan", the one in the week after this.
    [
      new RegExp(`\\b(?:next\\s+(${dayNames})|(${dayNames})\\s+depan)\\b`, 'giu'),
      (m) => {
        const weekday = WEEKDAYS[(m[1] ?? m[2]).toLowerCase()]
        return dateAt(m.index, m.index + m[0].length, m[0], onOrAfter(nextWeek(today), weekday))
      },
    ],
    // A bare weekday: the next one, today included.
    [
      new RegExp(`\\b(${dayNames})\\b`, 'giu'),
      (m) => dateAt(m.index, m.index + m[0].length, m[0], onOrAfter(today, WEEKDAYS[m[1].toLowerCase()])),
    ],
    // "in 3 days" / "3 hari lagi" / "dalam 2 minggu"
    [
      /\b(?:in\s+(\d{1,3})\s+(days?|weeks?)|(\d{1,3})\s+(hari|minggu|pekan)\s+lagi)\b/gi,
      (m) => {
        const n = Number(m[1] ?? m[3])
        const unit = (m[2] ?? m[4]).toLowerCase()
        const days = unit.startsWith('week') || unit.startsWith('minggu') || unit.startsWith('pekan') ? n * 7 : n
        return dateAt(m.index, m.index + m[0].length, m[0], addDays(today, days))
      },
    ],
    // "27 jul" / "jul 27" / "27 juli 2027"
    [
      new RegExp(`\\b(?:(\\d{1,2})\\s+(${monthNames})|(${monthNames})\\s+(\\d{1,2}))(?:\\s+(\\d{4}))?\\b`, 'giu'),
      (m) => {
        const day = Number(m[1] ?? m[4])
        const month = MONTHS[(m[2] ?? m[3]).toLowerCase()]
        const isoIn = (year: number) =>
          `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        // A day the month doesn't have ("31 feb", "31 sep") isn't a date, so the
        // words stay in the title instead of rolling into the next month.
        if (m[5]) {
          const iso = isoIn(Number(m[5]))
          return isRealDate(iso) ? dateAt(m.index, m.index + m[0].length, m[0], iso) : null
        }
        // No year: the next time that day comes round, this year or next. A
        // Feb 29 with no leap year in reach stays in the title.
        const year = fromISODate(today).getFullYear()
        const iso = [isoIn(year), isoIn(year + 1)].find((d) => isRealDate(d) && d >= today)
        return iso ? dateAt(m.index, m.index + m[0].length, m[0], iso) : null
      },
    ],
    // "2026-11-03", if the calendar has it: "2026-02-31" stays in the title.
    [/\b(\d{4}-\d{2}-\d{2})\b/g, (m) => (isRealDate(m[1]) ? dateAt(m.index, m.index + m[0].length, m[0], m[1]) : null)],
  ]
  for (const [pattern, build] of datePatterns) raws.push(...scan(input, pattern, build))

  // ---- Times ----
  const parts = Object.keys(DAY_PARTS).join('|')
  const timePatterns: Array<[RegExp, (m: RegExpExecArray) => Raw | null]> = [
    // "19:00", "7:30 pm", "jam 19.30", "at 7pm", "7 malam"
    [
      new RegExp(
        `\\b(?:(?:at|jam|pukul|@)\\s*)?(\\d{1,2})(?:([:.])(\\d{2}))?\\s*(am|pm|${parts})?\\b`,
        'giu',
      ),
      (m) => {
        const hasMinutes = m[3] !== undefined
        const suffix = m[4]?.toLowerCase()
        const prefixed = /^(?:at|jam|pukul|@)/i.test(m[0])
        // Without a prefix or a suffix, it has to look like a clock: a colon
        // ("9:30"), or a dot after a two-digit hour ("19.30", "07.30"). A bare
        // number is a quantity ("buy 2 apples"), and "2.50" is more likely a
        // price than ten to three.
        const clock = m[2] === ':' || (m[2] === '.' && m[1].length === 2)
        if (!suffix && !prefixed && !clock) return null
        let hour = Number(m[1])
        const minutes = hasMinutes ? Number(m[3]) : 0
        if (hour > 23 || minutes > 59) return null
        if (suffix === 'am' || suffix === 'pm') hour = shiftHour(hour, suffix)
        else if (suffix) hour = shiftHour(hour, DAY_PARTS[suffix].shift)
        const value = `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
        return {
          type: 'time',
          start: m.index,
          end: m.index + m[0].length,
          text: m[0].trim(),
          label: formatTimeLabel(value),
          value,
        }
      },
    ],
  ]
  for (const [pattern, build] of timePatterns) raws.push(...scan(input, pattern, build))

  // ---- Resolve ----
  // Earliest match wins, and the longest among those starting together, so
  // "next week" is one token rather than a weekday plus a stray word.
  raws.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const taken: Raw[] = []
  const seen = new Set<TokenType>()
  for (const raw of raws) {
    const key = raw.key ?? `${raw.type}:${raw.text.toLowerCase()}`
    if (ignore.has(key)) continue
    // One date, one time, one priority, one project; tags stack.
    if (raw.type !== 'tag' && seen.has(raw.type)) continue
    if (taken.some((t) => raw.start < t.end && t.start < raw.end)) continue
    taken.push({ ...raw, key })
    seen.add(raw.type)
  }

  const tokens: ParsedToken[] = taken.map((t) => ({
    type: t.type,
    key: t.key!,
    text: t.text,
    start: t.start,
    end: t.end,
    label: t.label,
    value: t.value,
  }))

  let title = input
  for (const t of [...taken].sort((a, b) => b.start - a.start)) {
    title = title.slice(0, t.start) + title.slice(t.end)
  }

  const date = taken.find((t) => t.type === 'date')
  const time = taken.find((t) => t.type === 'time')
  const priority = taken.find((t) => t.type === 'priority')
  const project = taken.find((t) => t.type === 'project')
  return {
    title: title.replace(/\s{2,}/g, ' ').trim(),
    tokens,
    dueDate: date?.value ?? null,
    // A phrase like "tonight" carries its own time unless one was typed too.
    dueTime: time?.value ?? date?.impliedTime ?? null,
    priority: (priority?.value as Priority | undefined) ?? null,
    tags: taken.filter((t) => t.type === 'tag').map((t) => t.value!),
    project: project ? { id: project.value, name: project.label } : null,
  }
}
