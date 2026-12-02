import { useMemo, useState } from 'react'
import { Hourglass, Timer } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { FocusSessionSheet } from '@/components/FocusSessionSheet'
import { SectionHeader } from '@/components/SectionHeader'
import { Button } from '@/components/ui/button'
import { useTasks } from '@/hooks/queries'
import { useToday } from '@/hooks/useToday'
import { addDays, fromISODate, relativeDayLabel, toISODate } from '@/lib/date'
import { focusName, formatDuration, timerSetFor } from '@/lib/focus'
import { inHistory, type HistoryKind } from '@/lib/focus-stats'
import { plainLine } from '@/lib/markdown-preview'
import type { FocusSession } from '@/lib/types'

/** "9:00 – 9:25 AM": one range, one AM/PM when both ends share it. */
const RANGE = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' })

// The day headers stay under the phone's top bar while their day scrolls by,
// as a task list's do.
const sticky = 'sticky top-(--topbar-h) z-10 bg-background pt-1'

const EMPTY: Record<HistoryKind, { title: string; description: string }> = {
  focus: {
    title: 'No sessions yet',
    description: 'Each finished session lands here, with how long it ran and what it was for.',
  },
  timer: {
    title: 'No timer runs yet',
    description: 'Each timer you finish lands here, with how long it ran and any notes it took.',
  },
}

// Finished focus sessions a day at a time, newest first: when, on what, for
// how long, and the start of the notes (the scratchpad each one took in, and
// whatever was written after). A Timer run that took the scratchpad is listed
// too, marked as one, and stays out of the day's total. A week shows to begin
// with and each "Show older" adds another, as far back as the app holds (60
// days). A tap opens the session to read all of its notes, or change them, its
// task or its length. With `kind="timer"` it's the Timer's history instead:
// every finished run, its length against what it was set for, and the day's
// total is theirs.
export function FocusSessionList({ sessions, kind = 'focus' }: { sessions: FocusSession[]; kind?: HistoryKind }) {
  const [weeks, setWeeks] = useState(1)
  const [openId, setOpenId] = useState<string | null>(null)
  const { tasks } = useTasks()
  const today = useToday()
  const titles = useMemo(() => new Map(tasks.map((t) => [t.id, t.title])), [tasks])
  const ended = useMemo(() => sessions.filter((s) => inHistory(s, kind)), [sessions, kind])
  const since = fromISODate(addDays(today, -(weeks * 7 - 1))).getTime()
  const days = useMemo(() => {
    const byDay = new Map<string, FocusSession[]>()
    for (const s of ended) {
      if (s.startedAt < since) continue
      const day = toISODate(new Date(s.startedAt))
      byDay.set(day, [...(byDay.get(day) ?? []), s])
    }
    return [...byDay]
  }, [ended, since])
  const opened = openId ? sessions.find((s) => s.id === openId) : undefined

  if (!ended.length) {
    return (
      <EmptyState icon={kind === 'timer' ? Hourglass : Timer} {...EMPTY[kind]} />
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {days.map(([day, list]) => (
        <section key={day}>
          <SectionHeader
            label={relativeDayLabel(day, today)}
            meta={formatDuration(list.reduce((sum, s) => (s.kind === kind ? sum + s.focusedSeconds : sum), 0))}
            className={sticky}
          />
          <ul className="flex flex-col divide-y divide-dashed divide-border">
            {list.map((s) => {
              const timer = s.kind === 'timer'
              const title = focusName(s, (id) => titles.get(id)) || (timer ? 'Timer' : 'Focus')
              // Its lines run on, two rows at most, without the pad's markup.
              const note = s.notes
                .split('\n')
                .map((line) => plainLine(line).trim())
                .filter(Boolean)
                .join(' · ')
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(s.id)}
                    className="flex w-full flex-col gap-1 rounded-lg px-1 py-2.5 text-left hover:bg-accent/60 active:bg-accent"
                  >
                    <span className="flex w-full items-center gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{title}</span>
                        <span className="num mt-0.5 block text-[13px] text-muted-foreground">
                          {kind === 'focus' && timer && s.label && 'Timer · '}
                          {RANGE.formatRange(s.startedAt, s.endedAt!)}
                          {kind === 'timer' && ` · ${timerSetFor(s)}`}
                        </span>
                      </span>
                      <span className="num shrink-0 text-[13px] font-medium">{formatDuration(s.focusedSeconds)}</span>
                    </span>
                    {note && <span className="line-clamp-2 text-[13px] text-muted-foreground">{note}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {days.length === 0 && (
        <p className="px-1 text-sm text-muted-foreground">Nothing this week.</p>
      )}
      {ended.some((s) => s.startedAt < since) && (
        <Button variant="ghost" className="self-center text-muted-foreground" onClick={() => setWeeks((w) => w + 1)}>
          Show older
        </Button>
      )}
      <FocusSessionSheet session={opened} open={!!opened} onOpenChange={(o) => !o && setOpenId(null)} />
    </div>
  )
}
