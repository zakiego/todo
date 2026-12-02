import { useMemo, useState } from 'react'
import { CalendarDays, Flame, Hourglass, type LucideIcon } from 'lucide-react'
import { SectionHeader } from '@/components/SectionHeader'
import { useTasks } from '@/hooks/queries'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useNow } from '@/lib/clock'
import { fromISODate } from '@/lib/date'
import { formatDuration, isLive } from '@/lib/focus'
import {
  dayOf,
  lastSevenDays,
  secondsByDay,
  streak,
  streakLabel,
  topTasks,
  type DayTotal,
  type TaskTotal,
} from '@/lib/focus-stats'
import type { FocusSession } from '@/lib/types'
import { cn } from '@/lib/utils'

/** The week chart's plot height, in px (the day labels sit below it). */
const PLOT_H = 112
const WEEKDAY = new Intl.DateTimeFormat([], { weekday: 'short' })
const WEEKDAY_LONG = new Intl.DateTimeFormat([], { weekday: 'long' })

// What the sessions add up to: today against the daily goal (this device's,
// from the settings), the streak of days that met it, the last seven days, and
// the tasks the time went to. The marks are the darker chart gold (--chart-
// focus), which clears 3:1 on the surface where the marker gold doesn't; the
// text stays in the text colours.
export function FocusStats({ sessions }: { sessions: FocusSession[] }) {
  const { dailyGoalMinutes } = useFocusPrefs()
  const live = sessions.find(isLive)
  const now = useNow(live?.status === 'running')
  const goal = dailyGoalMinutes * 60
  const today = dayOf(Date.now())
  const byDay = useMemo(() => secondsByDay(sessions, now), [sessions, now])
  const week = lastSevenDays(byDay, today)
  const top = useMemo(
    () => topTasks(sessions, fromISODate(week[0].day).getTime(), now),
    [sessions, week, now],
  )
  return (
    <div className="mb-10 flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <GoalTile seconds={byDay.get(today) ?? 0} goal={goal} />
        <StreakTile days={streak(byDay, today, goal)} />
      </div>
      <WeekChart week={week} goal={goal} today={today} caption="Focus over the last 7 days" />
      {top.length > 0 && <TopTasks top={top} />}
    </div>
  )
}

// A caption wraps to a second line rather than cutting off: a half-width tile
// on a 375px phone has about 90px for "of 2h 45m today". Narrower than 360px
// the icon goes above the text, which then has the tile's whole width.
const tile =
  'flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-card p-3 max-[359px]:flex-col max-[359px]:items-start max-[359px]:gap-2 sm:p-4'

// What the Timer's runs add up to: today's time and runs, the week's, and the
// last seven days a column each. No goal or streak: a timer is for the pasta,
// not a target. Only finished runs count, as only they're kept.
export function TimerStats({ sessions }: { sessions: FocusSession[] }) {
  const today = dayOf(Date.now())
  const byDay = useMemo(() => secondsByDay(sessions, Date.now(), 'timer'), [sessions])
  const week = lastSevenDays(byDay, today)
  const since = fromISODate(week[0].day).getTime()
  const runs = sessions.filter((s) => s.kind === 'timer' && s.endedAt !== null)
  const runsToday = runs.filter((s) => dayOf(s.startedAt) === today).length
  const runsThisWeek = runs.filter((s) => s.startedAt >= since).length
  return (
    <div className="mb-10 flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <CountTile icon={Hourglass} seconds={byDay.get(today) ?? 0} runs={runsToday} when="today" />
        <CountTile
          icon={CalendarDays}
          seconds={week.reduce((sum, d) => sum + d.seconds, 0)}
          runs={runsThisWeek}
          when="last 7 days"
        />
      </div>
      <WeekChart week={week} today={today} caption="Timers over the last 7 days" />
    </div>
  )
}

function CountTile({ icon: Icon, seconds, runs, when }: { icon: LucideIcon; seconds: number; runs: number; when: string }) {
  return (
    <div className={tile}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-xl font-bold leading-tight">{formatDuration(seconds)}</p>
        <p className="line-clamp-2 text-[13px] text-muted-foreground">
          {runs} {runs === 1 ? 'run' : 'runs'} {when}
        </p>
      </div>
    </div>
  )
}

// Today's focus against the goal: a meter whose unfilled track is a lighter
// step of its own gold, and the figure beside it.
function GoalTile({ seconds, goal }: { seconds: number; goal: number }) {
  const share = Math.min(1, seconds / goal)
  const circumference = 2 * Math.PI * 16
  return (
    <div className={tile}>
      <svg viewBox="0 0 40 40" className="size-10 shrink-0 -rotate-90" aria-hidden>
        <circle cx="20" cy="20" r="16" fill="none" strokeWidth="5" className="stroke-chart-focus/20" />
        {share > 0 && (
          <circle
            cx="20"
            cy="20"
            r="16"
            fill="none"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - share)}
            // No transition: a live session moves it every second, and a 500ms
            // ease each second makes it lurch rather than grow.
            className="stroke-chart-focus"
          />
        )}
      </svg>
      <div className="min-w-0">
        <p className="text-xl font-bold leading-tight">{formatDuration(seconds)}</p>
        <p className="line-clamp-2 text-[13px] text-muted-foreground">of {formatDuration(goal)} today</p>
      </div>
    </div>
  )
}

function StreakTile({ days }: { days: number }) {
  return (
    <div className={tile}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
        <Flame className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-xl font-bold leading-tight">{streakLabel(days)}</p>
        <p className="line-clamp-2 text-[13px] text-muted-foreground">goal streak</p>
      </div>
    </div>
  )
}

// One column a day, with the goal as a reference line. One series, so no
// legend: the heading names it and a key names the line. Only one value shows
// at a time, today's, or the day you point at or focus (every day is a button,
// so the keyboard reaches them too), and a table carries all seven for a
// screen reader.
function WeekChart({
  week,
  goal,
  today,
  caption,
}: {
  week: DayTotal[]
  /** The reference line. The Timer has no goal, so no line. */
  goal?: number
  today: string
  caption: string
}) {
  const [active, setActive] = useState<number | null>(null)
  // Headroom over the tallest mark, for its label (a minute at least, so an
  // empty week still has a scale).
  const top = Math.max(goal ?? 60, ...week.map((d) => d.seconds)) * 1.2
  const shown = active ?? week.length - 1
  const height = (seconds: number) => (seconds > 0 ? Math.max(2, (seconds / top) * PLOT_H) : 0)
  const total = week.reduce((sum, d) => sum + d.seconds, 0)
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold">
          Last 7 days <span className="num font-normal text-muted-foreground">· {formatDuration(total)}</span>
        </h2>
        {goal !== undefined && (
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="h-px w-3 bg-foreground/30" aria-hidden />
            Goal {formatDuration(goal)}
          </span>
        )}
      </div>
      <div className="relative" style={{ height: PLOT_H }} onPointerLeave={() => setActive(null)}>
        {goal !== undefined && (
          <div
            aria-hidden
            className="absolute inset-x-0 h-px bg-foreground/15"
            style={{ bottom: (goal / top) * PLOT_H }}
          />
        )}
        <div className="absolute inset-0 flex items-end gap-1">
          {week.map((d, i) => {
            const h = height(d.seconds)
            const name = d.day === today ? 'Today' : WEEKDAY_LONG.format(fromISODate(d.day))
            return (
              <button
                key={d.day}
                type="button"
                aria-label={`${name}: ${formatDuration(d.seconds)}`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(i)}
                className="relative flex h-full flex-1 items-end justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {/* The value and the dimming change at once, like every hover. */}
                {i === shown && (
                  <span className="num absolute whitespace-nowrap text-[11px] font-medium" style={{ bottom: h + 4 }}>
                    {formatDuration(d.seconds)}
                  </span>
                )}
                <span
                  className={cn(
                    'w-full max-w-6 rounded-t-[4px] bg-chart-focus',
                    active !== null && i !== active && 'opacity-45',
                  )}
                  style={{ height: h }}
                />
              </button>
            )
          })}
        </div>
      </div>
      <div className="mt-2 flex gap-1" aria-hidden>
        {week.map((d) => (
          <span
            key={d.day}
            className={cn(
              'flex-1 text-center text-[11px]',
              d.day === today ? 'font-semibold text-foreground' : 'text-muted-foreground',
            )}
          >
            {WEEKDAY.format(fromISODate(d.day))}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <tbody>
          {week.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day === today ? 'Today' : WEEKDAY_LONG.format(fromISODate(d.day))}</th>
              <td>{formatDuration(d.seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

// Where the week's time went: the top tasks, each with a thin bar against the
// first.
function TopTasks({ top }: { top: TaskTotal[] }) {
  const { tasks } = useTasks()
  const titles = useMemo(() => new Map(tasks.map((t) => [t.id, t.title])), [tasks])
  const most = top[0]?.seconds || 1
  return (
    <section className="mt-5">
      <SectionHeader label="Top tasks" meta="Last 7 days" />
      <ul className="flex flex-col gap-3.5 px-1 pt-1">
        {top.map((t) => (
          <li key={t.taskId ?? `label:${t.label}`}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate text-sm font-medium">{(t.taskId && titles.get(t.taskId)) || t.label}</span>
              <span className="num shrink-0 text-[13px] text-muted-foreground">{formatDuration(t.seconds)}</span>
            </div>
            <div className="mt-1.5 h-1 rounded-full bg-chart-focus/15">
              <div className="h-full rounded-full bg-chart-focus" style={{ width: `${(t.seconds / most) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
