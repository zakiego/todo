// The Focus timer's math, shared by the client (the ring, the optimistic
// writes) and the server (the commands, the per-minute cron), so both settle a
// session the same way. Pure and clock-free: every function takes the moment
// it's asked about, which keeps pauses, overtime and the long-break rhythm
// testable.
//
// A focus countdown never ends by itself: past its end it runs on as overtime
// until it's stopped, or a break or another session starts. Only a break ends
// at its end.
//
// Instants are epoch-ms in whole seconds. D1 stores seconds, and a row written
// optimistically has to equal the one the server echoes back, or it flickers.
import type { FocusKind, FocusSession, FocusTask } from './types'

export const FOCUS_COMMANDS = ['pause', 'resume', 'end', 'extend'] as const

/** The most tasks one session can be on. */
export const MAX_FOCUS_TASKS = 20
/** The longest a countdown runs: a start's length, or a break with its extensions. */
export const MAX_COUNTDOWN_SECONDS = 4 * 3600
/** What a break's "+5 min" adds to it. */
export const BREAK_EXTENSION_SECONDS = 5 * 60
export type FocusCommandType = (typeof FOCUS_COMMANDS)[number]

/** A tap on Pause, Resume, Stop or a break's "+5 min", carrying the moment it happened. */
export interface FocusCommand {
  type: FocusCommandType
  at: number
}

/** An instant floored to its whole second. */
export function wholeSecond(ms: number): number {
  return Math.floor(ms / 1000) * 1000
}

// A plain string status too, so the server can ask a raw row.
export function isLive(s: { status: string }): boolean {
  return s.status === 'running' || s.status === 'paused'
}

/** A finished Pomodoro: a focus countdown that reached its end (and maybe ran on past it). */
export function isPomodoro(s: Pick<FocusSession, 'kind' | 'mode' | 'status'>): boolean {
  return s.kind === 'focus' && s.mode === 'timer' && s.status === 'completed'
}

/**
 * The tasks for a list of ids, in its order and once each, titled by `titleOf`
 * (the server reads the database, the client its collection). An id it doesn't
 * know is left out, unless the session already `had` that task: then it keeps
 * its place and its old title, so editing a session never drops a task that's
 * been deleted since.
 */
export function pickFocusTasks(
  ids: string[],
  titleOf: (id: string) => string | undefined,
  had: FocusTask[] = [],
): FocusTask[] {
  const picked: FocusTask[] = []
  for (const id of new Set(ids)) {
    const title = titleOf(id) ?? had.find((t) => t.id === id)?.title
    if (title !== undefined) picked.push({ id, title })
  }
  return picked
}

/**
 * What a session is for, one entry each: its tasks' titles, or else the words
 * typed instead (a break's name). `titleOf` gives a task's title as it is now;
 * one it doesn't know, deleted since, keeps the title it had.
 */
export function focusTitles(
  s: Pick<FocusSession, 'tasks' | 'label'>,
  titleOf?: (id: string) => string | undefined,
): string[] {
  if (!s.tasks.length) return s.label ? [s.label] : []
  return s.tasks.map((t) => titleOf?.(t.id) ?? t.title)
}

/** The same in one line: "Write the report, Reply to Sam". Empty when it's for nothing. */
export function focusName(
  s: Pick<FocusSession, 'tasks' | 'label'>,
  titleOf?: (id: string) => string | undefined,
): string {
  return focusTitles(s, titleOf).join(', ')
}

/** Whether a session is on this task. */
export function isOnTask(s: Pick<FocusSession, 'tasks'>, taskId: string): boolean {
  return s.tasks.some((t) => t.id === taskId)
}

/**
 * A focus session's notes once it ends: the scratchpad it took in goes below
 * whatever was written already, a blank line between. An empty pad changes
 * nothing. The client runs it optimistically and the server for real, so the
 * two get the same text.
 */
export function addScratchpadNotes(notes: string, scratchpad: string): string {
  const text = scratchpad.trim()
  if (!text) return notes
  const before = notes.trimEnd()
  return before ? `${before}\n\n${text}` : text
}

/**
 * The scratchpad once a focus session's start brings the Todo pad over: the
 * Todo pad's text below whatever's left on it, a blank line between, the
 * first line's indent kept. An empty Todo pad changes nothing. The client runs
 * it optimistically and the server for real, like the notes.
 */
export function addTodoPad(scratchpad: string, todoPad: string): string {
  const text = todoPad.replace(/^\s*\n/, '').trimEnd()
  if (!text) return scratchpad
  const before = scratchpad.trimEnd()
  return before ? `${before}\n\n${text}` : text
}

/** Local midnight at the start of the day `ms` falls on. */
export function startOfDay(ms: number): number {
  return new Date(ms).setHours(0, 0, 0, 0)
}

/** Pomodoros finished today: the ones that started since local midnight. */
export function pomodorosToday(sessions: FocusSession[], now: number): number {
  const since = startOfDay(now)
  return sessions.filter((s) => isPomodoro(s) && s.startedAt >= since).length
}

type Clocked = Pick<
  FocusSession,
  'kind' | 'status' | 'plannedSeconds' | 'startedAt' | 'pausedAt' | 'pausedSeconds' | 'focusedSeconds'
>

/**
 * When a running countdown reaches zero: a break ends there, and a focus
 * session runs on as overtime. Null while paused, once ended, and for a
 * stopwatch.
 */
export function endsAt(s: Clocked): number | null {
  if (s.status !== 'running' || s.plannedSeconds === null) return null
  return s.startedAt + (s.plannedSeconds + s.pausedSeconds) * 1000
}

/** Seconds of focus by `now`: the clock minus its pauses, overtime included. A break stops at its length. */
export function focusedSecondsAt(s: Clocked, now: number): number {
  if (!isLive(s)) return s.focusedSeconds
  const until = s.status === 'paused' && s.pausedAt !== null ? s.pausedAt : now
  const seconds = Math.max(0, Math.floor((until - s.startedAt) / 1000) - s.pausedSeconds)
  return s.kind === 'break' && s.plannedSeconds !== null ? Math.min(seconds, s.plannedSeconds) : seconds
}

/** What's left on a countdown at `now`, 0 once it's up; null for a stopwatch. */
export function remainingSecondsAt(s: Clocked, now: number): number | null {
  if (s.plannedSeconds === null) return null
  return Math.max(0, s.plannedSeconds - focusedSecondsAt(s, now))
}

/** How far a focus countdown has run past its end: 0 until then, and for a stopwatch or a break. */
export function overtimeSecondsAt(s: Clocked, now: number): number {
  if (s.plannedSeconds === null) return 0
  return Math.max(0, focusedSecondsAt(s, now) - s.plannedSeconds)
}

/** Whether a live focus countdown has reached its end, and so runs on as overtime. */
export function inOvertime(s: Clocked, now: number): boolean {
  return s.kind === 'focus' && isLive(s) && remainingSecondsAt(s, now) === 0
}

/**
 * The live session's clock: what's left of a countdown, "+04:12" once a focus
 * countdown runs past its end, or how long a stopwatch has gone.
 */
export function liveClock(s: Clocked, now: number): string {
  const over = overtimeSecondsAt(s, now)
  if (over > 0) return `+${formatClock(over)}`
  return formatClock(remainingSecondsAt(s, now) ?? focusedSecondsAt(s, now))
}

/**
 * How far past its end a break that ran out has gone, counted like a focus
 * session's overtime: "00:00" at its end, then "+02:15".
 */
export function breakOverClock(s: Pick<FocusSession, 'endedAt'>, now: number): string {
  const over = s.endedAt === null ? 0 : Math.floor((now - s.endedAt) / 1000)
  return over > 0 ? `+${formatClock(over)}` : formatClock(0)
}

/**
 * The session after a command. A command carries the tap's own moment, so a
 * pause that reaches the server late (sent offline, say) still pauses where it
 * was tapped.
 *
 * An ended session ignores every command, which is what lets two devices, or a
 * device and the cron, end the same session without clashing. And a break
 * whose time is already up ends at its end with its full length, whatever the
 * command was: whoever notices first, the result is the same. A focus
 * countdown past its end is still running, so a command there lands where it
 * was tapped, and a stop counts the overtime too.
 *
 * Extend only lengthens a break, which moves its end: a focus countdown runs
 * on past its end anyway.
 */
export function applyCommand(s: FocusSession, cmd: FocusCommand): FocusSession {
  if (!isLive(s)) return s
  // Never before it started, or before the pause it would end.
  const at = Math.max(wholeSecond(cmd.at), s.startedAt, s.pausedAt ?? s.startedAt)
  const end = endsAt(s)
  if (s.kind === 'break' && end !== null && s.plannedSeconds !== null && at >= end) {
    return { ...s, status: 'completed', endedAt: end, focusedSeconds: s.plannedSeconds }
  }
  // The pauses so far, the one in progress included.
  const paused = s.pausedAt === null ? s.pausedSeconds : s.pausedSeconds + (at - s.pausedAt) / 1000
  switch (cmd.type) {
    case 'pause':
      return s.status === 'running' ? { ...s, status: 'paused', pausedAt: at } : s
    case 'resume':
      return s.status === 'paused' ? { ...s, status: 'running', pausedAt: null, pausedSeconds: paused } : s
    case 'end': {
      const focused = focusedSecondsAt(s, at)
      return {
        ...s,
        // A countdown stopped short of its end was stopped early; one that
        // reached it finished. A stopwatch has no end to reach, so stopping it
        // is how it finishes.
        status: s.plannedSeconds !== null && focused < s.plannedSeconds ? 'stopped' : 'completed',
        pausedAt: null,
        pausedSeconds: paused,
        endedAt: at,
        focusedSeconds: focused,
      }
    }
    case 'extend': {
      if (s.kind !== 'break' || s.plannedSeconds === null) return s
      const planned = Math.min(s.plannedSeconds + BREAK_EXTENSION_SECONDS, MAX_COUNTDOWN_SECONDS)
      return planned === s.plannedSeconds ? s : { ...s, plannedSeconds: planned }
    }
  }
}

/** The Pomodoro rhythm: how long each phase runs, and how often the long break comes. */
export interface FocusRhythm {
  focusMinutes: number
  shortBreakMinutes: number
  longBreakMinutes: number
  longBreakEvery: number
}

export interface FocusPhase {
  kind: FocusKind
  /** "Focus", "Short break" or "Long break". */
  label: string
  seconds: number
}

/**
 * What follows a phase: a break after focus, focus after a break. Every
 * `longBreakEvery`-th pomodoro of the day earns the long break. `pomodoros`
 * counts today's finished ones, the one that just ended included.
 */
export function nextPhase(after: FocusKind, pomodoros: number, rhythm: FocusRhythm): FocusPhase {
  if (after === 'break') return { kind: 'focus', label: 'Focus', seconds: rhythm.focusMinutes * 60 }
  return pomodoros > 0 && pomodoros % rhythm.longBreakEvery === 0
    ? { kind: 'break', label: 'Long break', seconds: rhythm.longBreakMinutes * 60 }
    : { kind: 'break', label: 'Short break', seconds: rhythm.shortBreakMinutes * 60 }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The ring's digits: "25:00", "04:59", or "1:02:03" past the hour. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}

/** A total: "25m", "1h 40m", "2h"; under a minute "45s"; nothing at all "0m". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s === 0) return '0m'
  if (s < 60) return `${s}s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/** What a Timer run was set for: "10m timer", or a stopwatch with no length. */
export function timerSetFor(s: Pick<FocusSession, 'mode' | 'plannedSeconds'>): string {
  if (s.mode === 'stopwatch' || !s.plannedSeconds) return 'Stopwatch'
  return `${formatDuration(s.plannedSeconds)} timer`
}
