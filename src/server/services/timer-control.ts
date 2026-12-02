// Driving the countdown Timer from outside the app: the MCP tools and the REST
// API. A device runs its own copy and sends the server each tap
// (src/lib/timer-actions.ts); these make the same changes to the account's copy
// at the server's "now", through the same two writes the app uses (putTimer for
// a tap, handTimerPads for a start or a Done), so the pads, the push and the
// Timer's history come out exactly as they would from a tap. Devices pick the
// change up on their next pull (on focus or reconnect).
import { z } from 'zod'
import type { DB } from '@/db'
import type { FocusSession } from '@/lib/types'
import {
  MAX_TIMER_LABEL,
  MAX_TIMER_SECONDS,
  TIMER_EXTENSION_SECONDS,
  applyTimerCommand,
  startTimer,
  timerLeftAt,
  type TimerState,
} from '@/lib/timer'
import { formatClock } from '@/lib/focus'
import { handTimerPads } from './focus'
import { putTimer, readTimer, timerOf } from './timers'

/** The account's timer as an agent reads it: the clock worked out for `now`. */
export interface TimerView {
  id: string
  label: string
  /** The whole length in seconds, with any +1 min. */
  seconds: number
  /** done = it went off and is waiting to be put away (Done) or started again. */
  status: 'running' | 'paused' | 'done'
  secondsLeft: number
  /** When a running timer goes off (epoch ms); null otherwise. */
  endsAt: number | null
  /** When it went off (epoch ms); null until it has. */
  doneAt: number | null
}

type DoneTimer = TimerState & { status: 'done' }

// A running timer past its end has gone off, whether or not a device rang for
// it: the server's copy only says so once a device tells it.
function settled(t: TimerState, now: number): TimerState {
  if (t.status !== 'running' || t.endsAt > now) return t
  return { id: t.id, label: t.label, seconds: t.seconds, status: 'done', doneAt: t.endsAt }
}

export function timerView(t: TimerState | null, now: number): TimerView | null {
  if (!t) return null
  const s = settled(t, now)
  return {
    id: s.id,
    label: s.label,
    seconds: s.seconds,
    status: s.status,
    secondsLeft: timerLeftAt(s, now),
    endsAt: s.status === 'running' ? s.endsAt : null,
    doneAt: s.status === 'done' ? s.doneAt : null,
  }
}

/** The account's timer, or null when none is set (get_timer). */
export async function getTimerNow(db: DB, userId: string, now: number = Date.now()): Promise<{ timer: TimerView | null }> {
  return { timer: timerView(timerOf(await readTimer(db, userId), now), now) }
}

export const timerStartInput = z
  .strictObject({
    minutes: z.number().int().min(0).max(24 * 60).optional().describe('Whole minutes. Added to `seconds`.'),
    seconds: z.number().int().min(0).max(MAX_TIMER_SECONDS).optional().describe('Seconds. Added to `minutes`.'),
    label: z.string().max(MAX_TIMER_LABEL).optional().describe('What it is for, e.g. "Tea". Optional.'),
    replace: z
      .boolean()
      .optional()
      .describe(
        'Start over a timer that is still running or paused (it is dropped, not saved). Without it, that is refused.',
      ),
  })
  .refine(
    (v) => {
      const total = (v.minutes ?? 0) * 60 + (v.seconds ?? 0)
      return total >= 1 && total <= MAX_TIMER_SECONDS
    },
    { message: `Give the length as minutes and/or seconds: at least 1 second, at most ${MAX_TIMER_SECONDS} (23:59:59).` },
  )
export type TimerStartInput = z.infer<typeof timerStartInput>

const endedOf = (t: DoneTimer) => ({ id: t.id, label: t.label, seconds: t.seconds, doneAt: t.doneAt })

/**
 * Start a timer now (start_timer), the way the app's Start does: one that went
 * off is put away first (kept in the history, taking the scratchpad), and the
 * Todo pad comes over onto the scratchpad unless a focus session is live.
 */
export async function startTimerNow(
  db: DB,
  userId: string,
  input: TimerStartInput,
  now: number = Date.now(),
): Promise<{ timer: TimerView | null; saved: FocusSession | null }> {
  const data = timerStartInput.parse(input)
  const old = timerOf(await readTimer(db, userId), now)
  const current = old && settled(old, now)
  if (current && current.status !== 'done' && !data.replace) {
    throw new Error(
      `A timer is already ${current.status} (${formatClock(timerLeftAt(current, now))} left). Finish it with ` +
        'timer_action done, or pass replace: true to start over.',
    )
  }
  const seconds = (data.minutes ?? 0) * 60 + (data.seconds ?? 0)
  const next = startTimer(crypto.randomUUID(), seconds, data.label ?? '', now)
  if (next.status !== 'running') throw new Error('Could not start the timer.')
  const result = await handTimerPads(
    db,
    userId,
    {
      ended: current?.status === 'done' ? endedOf(current) : undefined,
      starts: { id: next.id, label: next.label, seconds: next.seconds, endsAt: next.endsAt },
    },
    now,
  )
  return { timer: timerView(result.timer, now), saved: result.session }
}

export const timerActionInput = z.strictObject({
  action: z
    .enum(['pause', 'resume', 'add_minute', 'done', 'cancel'])
    .describe(
      'pause; resume; add_minute (+1 min; on a timer that went off, it runs one more minute); done (put it ' +
        'away: kept in the history with how long it ran, and it takes the scratchpad as its notes; one still ' +
        'running finishes early); cancel (drop it with no record).',
    ),
})
export type TimerActionInput = z.infer<typeof timerActionInput>

/** A tap on the account's timer, now (timer_action). */
export async function runTimerAction(
  db: DB,
  userId: string,
  input: TimerActionInput,
  now: number = Date.now(),
): Promise<{ timer: TimerView | null; saved?: FocusSession | null }> {
  const { action } = timerActionInput.parse(input)
  const base = timerOf(await readTimer(db, userId), now)
  if (!base) throw new Error('No timer is set.')
  const t = settled(base, now)
  const put = async (next: TimerState | null, onto: TimerState | null | undefined) =>
    ({ timer: timerView((await putTimer(db, userId, { next, base: onto }, now)).timer, now) })

  switch (action) {
    case 'pause':
    case 'resume': {
      if (t.status === 'done') throw new Error('The timer already went off: put it away with done, or add_minute.')
      const next = applyTimerCommand(t, action, now)
      return next === t ? { timer: timerView(t, now) } : put(next, base)
    }
    case 'add_minute': {
      // On one that went off, the same run goes on for another minute, as the
      // app's +1 min does: a new start, with the pads left as they are.
      if (t.status === 'done') return put(startTimer(crypto.randomUUID(), TIMER_EXTENSION_SECONDS, t.label, now), undefined)
      const next = applyTimerCommand(t, 'add', now)
      return next === t ? { timer: timerView(t, now) } : put(next, base)
    }
    case 'done': {
      const ended =
        t.status === 'done'
          ? endedOf(t)
          : { id: t.id, label: t.label, seconds: t.seconds, doneAt: now, ran: t.seconds - timerLeftAt(t, now) }
      const result = await handTimerPads(db, userId, { ended }, now)
      return { timer: timerView(result.timer, now), saved: result.session }
    }
    case 'cancel':
      return put(null, base)
  }
}
