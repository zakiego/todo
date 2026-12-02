// The countdown Timer: a plain timer for anything, apart from Focus. It runs
// beside a focus session, never counts toward the stats, and stops at zero, where
// a focus countdown runs on as overtime.
//
// One per account, the same on every device. Each device runs its own copy, in
// one small store backed by localStorage, so it works offline and survives a
// reload, and sends every tap to the server, which keeps the account's copy
// and its push, and settles the Focus pads when one starts or is put away
// (timer-actions.ts). The math here is pure and clock-free like Focus's
// (focus.ts): every function takes the moment it's asked about.
import { wholeSecond } from './focus'

/** 23:59:59. */
export const MAX_TIMER_SECONDS = 24 * 3600 - 1
export const MAX_TIMER_LABEL = 100
/** What the +1 min button adds. */
export const TIMER_EXTENSION_SECONDS = 60
/** How long a timer that went off while the app was away still gets its card. */
const DONE_CARD_MS = 30 * 60_000

interface TimerBase {
  /** New for every start: the ring's key, and the push's. */
  id: string
  label: string
  /** The whole length, with any +1 min. */
  seconds: number
}

export type TimerState =
  | (TimerBase & { status: 'running'; endsAt: number })
  | (TimerBase & { status: 'paused'; left: number })
  | (TimerBase & { status: 'done'; doneAt: number })

export type TimerCommand = 'pause' | 'resume' | 'add'

const baseOf = ({ id, label, seconds }: TimerBase): TimerBase => ({ id, label, seconds })

export function startTimer(id: string, seconds: number, label: string, now: number): TimerState {
  const length = Math.min(seconds, MAX_TIMER_SECONDS)
  return { id, label: label.trim(), seconds: length, status: 'running', endsAt: wholeSecond(now) + length * 1000 }
}

/** Whole seconds left at `now`, 0 once it's up. */
export function timerLeftAt(t: TimerState, now: number): number {
  if (t.status === 'done') return 0
  if (t.status === 'paused') return t.left
  return Math.max(0, Math.ceil((t.endsAt - now) / 1000))
}

/** How far through it is, 0 to 1. */
export function timerProgressAt(t: TimerState, now: number): number {
  return t.status === 'done' ? 1 : 1 - timerLeftAt(t, now) / t.seconds
}

/** The timer after a tap. A timer that's gone off ignores all of them. */
export function applyTimerCommand(t: TimerState, cmd: TimerCommand, now: number): TimerState {
  if (t.status === 'done') return t
  switch (cmd) {
    case 'pause':
      return t.status === 'running' ? { ...baseOf(t), status: 'paused', left: timerLeftAt(t, now) } : t
    case 'resume':
      if (t.status !== 'paused') return t
      return { ...baseOf(t), status: 'running', endsAt: wholeSecond(now) + t.left * 1000 }
    case 'add': {
      const left = timerLeftAt(t, now)
      const added = Math.min(TIMER_EXTENSION_SECONDS, MAX_TIMER_SECONDS - left)
      if (added <= 0) return t
      const seconds = Math.min(t.seconds + added, MAX_TIMER_SECONDS)
      return t.status === 'running'
        ? { ...t, seconds, endsAt: t.endsAt + added * 1000 }
        : { ...t, seconds, left: left + added }
    }
  }
}

/** The timer once it's gone off, at the end it was counting to. */
export function finishTimer(t: TimerState & { status: 'running' }): TimerState {
  return { ...baseOf(t), status: 'done', doneAt: t.endsAt }
}

/**
 * Whether two copies are the same timer in the same state. One that's running
 * past its end is the same as that run gone off: a device that rang for it and
 * one that didn't (in the background, say) still agree.
 */
export function sameTimer(a: TimerState | null, b: TimerState | null): boolean {
  if (!a || !b) return a === b
  if (a.id !== b.id || a.label !== b.label || a.seconds !== b.seconds) return false
  const end = (t: TimerState) => (t.status === 'running' ? t.endsAt : t.status === 'done' ? t.doneAt : null)
  if (a.status === 'paused' || b.status === 'paused') {
    return a.status === 'paused' && b.status === 'paused' && a.left === b.left
  }
  return end(a) === end(b)
}

/** A timer from whatever was stored, or none when it doesn't read back as one. */
export function parseTimer(raw: unknown, now: number): TimerState | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const valid =
    typeof v.id === 'string' &&
    v.id !== '' &&
    typeof v.label === 'string' &&
    typeof v.seconds === 'number' &&
    Number.isInteger(v.seconds) &&
    v.seconds > 0 &&
    v.seconds <= MAX_TIMER_SECONDS
  if (!valid) return null
  const base = { id: v.id as string, label: v.label as string, seconds: v.seconds as number }
  const instant = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
  if (v.status === 'running' && instant(v.endsAt)) return { ...base, status: 'running', endsAt: v.endsAt }
  if (v.status === 'paused' && typeof v.left === 'number' && Number.isInteger(v.left) && v.left >= 0) {
    return { ...base, status: 'paused', left: v.left }
  }
  if (v.status === 'done' && instant(v.doneAt) && now - v.doneAt < DONE_CARD_MS) {
    return { ...base, status: 'done', doneAt: v.doneAt }
  }
  return null
}

// ---- The store ----

const KEY = 'todo:timer'

function read(): TimerState | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw ? parseTimer(JSON.parse(raw), Date.now()) : null
  } catch {
    return null
  }
}

let current: TimerState | null | undefined
const listeners = new Set<() => void>()

export function getTimer(): TimerState | null {
  if (current === undefined) current = read()
  return current
}

export function setTimer(next: TimerState | null): void {
  current = next
  try {
    if (next) window.localStorage.setItem(KEY, JSON.stringify(next))
    else window.localStorage.removeItem(KEY)
  } catch {
    // Private mode or over quota: it still runs here, it just won't survive a reload.
  }
  for (const l of listeners) l()
}

// Another tab starting or stopping it counts too.
function onStorage(e: StorageEvent) {
  if (e.key !== KEY) return
  current = read()
  for (const l of listeners) l()
}

export function subscribeTimer(listener: () => void): () => void {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}
