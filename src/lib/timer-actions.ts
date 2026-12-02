// What a tap on the Timer does: the change is on the device at once, and the
// server hears about it after, one request at a time so they land in order.
// The server keeps the account's timer, so every device shows the same one,
// and each answer is the timer as it stands there, which this device takes
// once it has nothing newer of its own still to send. A tap made on a copy
// that was out of date (another device paused it meanwhile, say) is turned
// down, and the answer shows what happened instead. A request that fails
// leaves this copy as it is until the next pull, and any pad it took goes back.
import * as timerFns from '@/server/timers'
import { silenceAlarm, unlockAudio } from './chime'
import { focusCollection, sendTimerPads, sendWhenOnline } from './collections'
import { isLive } from './focus'
import { setFocusPrefs } from './focus-prefs'
import { handOffPads } from './scratchpad'
import {
  applyTimerCommand,
  finishTimer,
  getTimer,
  parseTimer,
  sameTimer,
  setTimer,
  startTimer,
  timerLeftAt,
  type TimerCommand,
  type TimerState,
} from './timer'

type DoneTimer = TimerState & { status: 'done' }
type RunningTimer = TimerState & { status: 'running' }

let sending: Promise<unknown> = Promise.resolve()
// Requests sent and not yet answered: an answer only counts when it's the last.
let queued = 0

const warn = (e: unknown) => console.warn('[timer] not synced', e)

function send(request: () => Promise<TimerState | null>) {
  queued++
  sending = sending.then(async () => {
    try {
      const timer = await request()
      if (queued === 1) settle(timer)
    } catch (e) {
      warn(e)
    } finally {
      queued--
    }
  })
}

// The server's timer, here. One another device started, stopped or changed
// also stops an alarm still ringing for the old one.
function settle(server: TimerState | null) {
  const timer = server && parseTimer(server, Date.now())
  if (sameTimer(getTimer(), timer)) return
  silenceAlarm()
  setTimer(timer)
}

// `base` is the timer the tap was made on. Left out, the tap goes whatever the
// server has, as a start does.
function put(next: TimerState | null, base?: TimerState | null) {
  send(() => sendWhenOnline(() => timerFns.putTimer({ data: { next, base } })).then((r) => r.timer))
}

let pulling = false

/** Bring this device up to date with the account's timer. Another pull still waiting covers this one. */
export function pullTimer(): void {
  if (pulling) return
  pulling = true
  send(() =>
    timerFns
      .fetchTimer()
      .then((r) => r.timer)
      .finally(() => {
        pulling = false
      }),
  )
}

// The pads go the way a focus session's do: one put away takes the scratchpad,
// and one starting brings the Todo pad over. A live session owns them, so a
// timer running beside it leaves them alone. Either way a run put away is kept
// for the Timer's history, and the timer's own change rides on the same request.
function handOn(ended: Ended | null, starts: RunningTimer | null) {
  const live = focusCollection.toArray.some(isLive)
  if (live && !ended) {
    if (starts) put(starts)
    return
  }
  const pads = handOffPads(live ? {} : { takes: ended !== null, starts: starts !== null })
  if (starts && !live) setFocusPrefs({ padTab: 'scratchpad' })
  const input = {
    ended: ended
      ? {
          id: ended.timer.id,
          label: ended.timer.label,
          seconds: ended.timer.seconds,
          doneAt: ended.doneAt,
          ran: ended.ran,
        }
      : undefined,
    starts: starts
      ? { id: starts.id, label: starts.label, seconds: starts.seconds, endsAt: starts.endsAt }
      : undefined,
  }
  send(() => sendTimerPads(input, pads))
}

// A timer being put away: one that went off, or one finished early, which ran
// for `ran` seconds of its length.
interface Ended {
  timer: TimerState
  doneAt: number
  ran?: number
}

const wentOff = (timer: DoneTimer): Ended => ({ timer, doneAt: timer.doneAt })

// Every start is a tap, which is also when iOS lets the alarm ring later.
function begin(seconds: number, label: string): RunningTimer {
  unlockAudio()
  silenceAlarm()
  const timer = startTimer(crypto.randomUUID(), seconds, label, Date.now()) as RunningTimer
  setTimer(timer)
  return timer
}

/** A new timer. Again on one that's gone off puts that one away first. */
export function startCountdown(seconds: number, label: string): void {
  const old = getTimer()
  handOn(old?.status === 'done' ? wentOff(old) : null, begin(seconds, label))
}

/** +1 min on one that's gone off: the same run goes on, so the pads stay as they are. */
export function extendFinishedCountdown(seconds: number, label: string): void {
  put(begin(seconds, label))
}

export function commandCountdown(cmd: TimerCommand): void {
  const timer = getTimer()
  if (!timer) return
  const next = applyTimerCommand(timer, cmd, Date.now())
  if (next === timer) return
  if (next.status === 'running') unlockAudio()
  setTimer(next)
  put(next, timer)
}

/**
 * Gone off, on a page that rings for it. One on screen tells the server, so the
 * cron needn't push. A hidden one keeps it to itself: the server's copy running
 * past its end is the same as this, and its push still goes.
 */
export function finishCountdown(timer: RunningTimer, { keepPush = false } = {}): void {
  const done = finishTimer(timer)
  setTimer(done)
  if (!keepPush) put(done, timer)
}

/**
 * Done: the run is over and takes the scratchpad with it, like a focus
 * session's Stop. One still running or paused finishes early, for as long as
 * it ran.
 */
export function putAwayCountdown(): void {
  const timer = takeDown()
  if (!timer) return
  if (timer.status === 'done') return handOn(wentOff(timer), null)
  const now = Date.now()
  handOn({ timer, doneAt: now, ran: timer.seconds - timerLeftAt(timer, now) }, null)
}

/** Cancel it, like a focus session's Cancel: the pad stays. Returns what was there, for Undo. */
export function clearCountdown(): TimerState | null {
  const timer = takeDown()
  if (timer) put(null, timer)
  return timer
}

function takeDown(): TimerState | null {
  const timer = getTimer()
  silenceAlarm()
  setTimer(null)
  return timer
}

/** Undo a cancel: it carries on as if it had never stopped, over one started since. */
export function restoreCountdown(timer: TimerState): void {
  setTimer(timer)
  put(timer)
}
