import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Video } from 'lucide-react'
import { SectionHeader } from '@/components/SectionHeader'
import { Button } from '@/components/ui/button'
import { googleEventsQuery, useSessionUser } from '@/hooks/queries'
import {
  endLabel,
  eventPhase,
  eventsOnDay,
  startLabel,
  type CalendarEvent,
  type EventPhase,
} from '@/lib/google-calendar'
import { cn } from '@/lib/utils'

// Re-renders on each new minute, which is as fine as an event's time gets.
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(Date.now())
        schedule()
      }, 60_000 - (Date.now() % 60_000) + 50)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [])
  return now
}

// The day's Google Calendar events above the tasks due today. Nothing at all
// when no calendar is linked or the day is free, so Today looks as it always
// did. Events that have ended fold behind a count, so a full morning of
// meetings doesn't push the tasks down by the afternoon.
export function TodayEvents({ day }: { day: string }) {
  const userId = useSessionUser()?.id ?? ''
  const { data } = useQuery(googleEventsQuery(day, userId))
  const now = useMinute()
  const [showEnded, setShowEnded] = useState(false)

  if (!data || data.status === 'unconfigured' || data.status === 'disconnected') return null

  if (data.status === 'reconnect') {
    return (
      <section className="mb-7">
        <SectionHeader label="Events" />
        <p className="px-1 text-sm text-muted-foreground">
          Google Calendar lost access.{' '}
          <Link to="/settings" className="font-medium text-foreground underline-offset-4 hover:underline">
            Reconnect
          </Link>
        </p>
      </section>
    )
  }

  const events = eventsOnDay(data.events, day)
  if (!events.length) return null
  const rows = events.map((e) => ({ event: e, phase: eventPhase(e, now) }))
  const ended = rows.filter((r) => r.phase === 'past').length
  const shown = showEnded ? rows : rows.filter((r) => r.phase !== 'past')

  return (
    <section className="mb-7">
      <div className="flex items-center gap-2">
        <SectionHeader className="min-w-0 flex-1" label="Events" count={events.length} />
        {ended > 0 && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showEnded}
            className="-my-1 h-8 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setShowEnded((v) => !v)}
          >
            {showEnded ? 'Hide ended' : `${ended} ended`}
          </Button>
        )}
      </div>
      {shown.length > 0 && (
        <ul className="flex flex-col divide-y divide-dashed divide-border">
          {shown.map(({ event, phase }) => (
            <EventRow key={event.id} event={event} phase={phase} day={day} />
          ))}
        </ul>
      )}
    </section>
  )
}

function EventRow({ event, phase, day }: { event: CalendarEvent; phase: EventPhase; day: string }) {
  const live = phase === 'now' && !event.allDay
  // Read once: adding the class later, when the event ends, would replay it.
  const [fadeIn] = useState(phase === 'past')
  const detail = [endLabel(event, day), event.location].filter(Boolean).join(' · ')
  const title = (
    <>
      <div className="flex items-baseline gap-2">
        <span className={cn('num shrink-0 text-xs', live ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
          {live ? 'Now' : startLabel(event, day)}
        </span>
        <span
          dir="auto"
          title={event.title}
          className={cn(
            'line-clamp-2 [overflow-wrap:anywhere] text-[15px] font-medium leading-snug',
            phase === 'past' && 'text-muted-foreground',
          )}
        >
          {event.title}
        </span>
      </div>
      {detail && (
        <p dir="auto" className="mt-0.5 line-clamp-1 [overflow-wrap:anywhere] text-[13px] text-muted-foreground">
          {detail}
        </p>
      )}
    </>
  )

  // The divider is the li's and the rounded hover plate the row's, as in
  // TaskList: a rounded box would bend the dashed rule in at both ends. An
  // ended row only mounts when "N ended" opens, so it fades in the way an opened
  // TaskList section does; one that ends while on screen stays put.
  return (
    <li className={cn(fadeIn && 'animate-fade')}>
      {/* Lit by the row's own link only, so pointing at Join doesn't light the
          row, and only for a real hover, so a tap doesn't leave it lit. */}
      <div className="relative flex items-start gap-3 rounded-lg py-2.5 pr-2 pl-1 pointer-fine:has-[[data-row-link]:hover]:bg-accent/60 has-[[data-row-link]:active]:bg-accent/60">
        {/* The calendar's own color, in the column the task checkboxes sit in,
            so an event's title lines up with a task's. */}
        <div className="flex h-[1lh] w-[22px] shrink-0 items-center justify-center text-[15px] leading-snug">
          <span
            aria-hidden
            className={cn('h-4 w-1 rounded-full bg-brand', phase === 'past' && 'opacity-40')}
            style={event.color ? { backgroundColor: event.color } : undefined}
          />
        </div>
        {event.url ? (
          // The whole row opens the event in Google Calendar; the stretched
          // ::after covers the row while Join stays on top of it.
          <a
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
            data-row-link
            className="min-w-0 flex-1 outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
          >
            {title}
            <span className="sr-only">, {event.calendar}, opens in Google Calendar</span>
          </a>
        ) : (
          <div className="min-w-0 flex-1">{title}</div>
        )}
        {event.meetUrl && phase !== 'past' && (
          <Button
            variant="outline"
            size="xs"
            // 24px to look at, 44px to hit: a near miss would open the event
            // instead of the call.
            className="relative z-[1] self-center before:absolute before:-inset-x-1 before:-inset-y-2.5"
            aria-label={`Join ${event.title}`}
            render={<a href={event.meetUrl} target="_blank" rel="noopener noreferrer" />}
          >
            <Video />
            Join
          </Button>
        )}
      </div>
    </li>
  )
}
