// Focus timer preferences: the Pomodoro rhythm, what happens when a phase ends,
// the sounds (which the countdown Timer shares, along with the last length it
// was set to), the daily goal, and whether the scratchpad is left open, and on
// which pad, how the timer is drawn, and whether the Notebook's full screen shows it.
// Per device, like the view prefs: they live in localStorage, and anything
// that doesn't read back as a sensible value falls back to its default rather
// than breaking the timer.
//
// Several places read them at once (the screen, its settings, the runner that
// ends a session), so they're one small store rather than each its own state.
import type { FocusRhythm } from './focus'
import { ALARM_SOUNDS, RUNNING_SOUNDS, type AlarmSound, type RunningSound } from './soundscapes'
import type { FocusMode } from './types'

export interface FocusPrefs extends FocusRhythm {
  /** Countdown or stopwatch, for the next session. */
  mode: FocusMode
  /** Start the break by itself when a focus session ends. */
  autoStartBreak: boolean
  /** Sound at all. Off silences everything below. */
  sound: boolean
  /** What plays while a focus session or the Timer runs. */
  runningSound: RunningSound
  /** What rings when a countdown ends while the app is on screen. */
  alarmSound: AlarmSound
  /** The Timer's length, as last set. */
  timerSeconds: number
  /** Keep the screen awake while a session runs on the Focus screen. */
  keepScreenOn: boolean
  /** Minutes of focus that make a good day. */
  dailyGoalMinutes: number
  /** The scratchpad stays open beside the timer (desktop only). */
  scratchpadOpen: boolean
  /** Which pad the scratchpad shows: its own, or the Todo pad for the next session. */
  padTab: PadTab
  /** How the time is drawn on Focus and the Timer. */
  timerFace: TimerFace
  /** The Timer is docked beside the Notebook's full-screen page (desktop only). */
  notebookTimer: boolean
}

export type PadTab = 'scratchpad' | 'todo'

/** The timer's look: the ring, a dial of ticks, a bar under the digits, or the digits alone. */
export const TIMER_FACES = ['ring', 'ticks', 'bar', 'digits'] as const
export type TimerFace = (typeof TIMER_FACES)[number]

export const DEFAULT_FOCUS_PREFS: FocusPrefs = {
  mode: 'timer',
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakEvery: 4,
  autoStartBreak: false,
  sound: true,
  runningSound: 'none',
  alarmSound: 'bell',
  timerSeconds: 5 * 60,
  keepScreenOn: true,
  dailyGoalMinutes: 120,
  scratchpadOpen: false,
  padTab: 'scratchpad',
  timerFace: 'ring',
  notebookTimer: true,
}

type NumberKey =
  | 'focusMinutes'
  | 'shortBreakMinutes'
  | 'longBreakMinutes'
  | 'longBreakEvery'
  | 'dailyGoalMinutes'
  | 'timerSeconds'

/** The whole numbers each setting may take, inclusive. */
export const FOCUS_LIMITS: Record<NumberKey, readonly [number, number]> = {
  focusMinutes: [1, 180],
  shortBreakMinutes: [1, 60],
  longBreakMinutes: [1, 90],
  longBreakEvery: [2, 8],
  dailyGoalMinutes: [15, 720],
  timerSeconds: [0, 24 * 3600 - 1],
}

const KEY = 'todo:focus-prefs'

/** Prefs from whatever was stored, each field checked on its own. */
export function parseFocusPrefs(raw: unknown): FocusPrefs {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_FOCUS_PREFS
  const num = (key: NumberKey) => {
    const [lo, hi] = FOCUS_LIMITS[key]
    const n = v[key]
    return typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi ? n : d[key]
  }
  const bool = (key: 'autoStartBreak' | 'sound' | 'keepScreenOn' | 'scratchpadOpen' | 'notebookTimer') =>
    typeof v[key] === 'boolean' ? (v[key] as boolean) : d[key]
  return {
    mode: v.mode === 'stopwatch' || v.mode === 'timer' ? v.mode : d.mode,
    focusMinutes: num('focusMinutes'),
    shortBreakMinutes: num('shortBreakMinutes'),
    longBreakMinutes: num('longBreakMinutes'),
    longBreakEvery: num('longBreakEvery'),
    autoStartBreak: bool('autoStartBreak'),
    sound: bool('sound'),
    runningSound: RUNNING_SOUNDS.includes(v.runningSound as RunningSound)
      ? (v.runningSound as RunningSound)
      : d.runningSound,
    alarmSound: ALARM_SOUNDS.includes(v.alarmSound as AlarmSound) ? (v.alarmSound as AlarmSound) : d.alarmSound,
    timerSeconds: num('timerSeconds'),
    keepScreenOn: bool('keepScreenOn'),
    dailyGoalMinutes: num('dailyGoalMinutes'),
    scratchpadOpen: bool('scratchpadOpen'),
    padTab: v.padTab === 'todo' || v.padTab === 'scratchpad' ? v.padTab : d.padTab,
    timerFace: TIMER_FACES.includes(v.timerFace as TimerFace) ? (v.timerFace as TimerFace) : d.timerFace,
    notebookTimer: bool('notebookTimer'),
  }
}

function read(): FocusPrefs {
  if (typeof window === 'undefined') return DEFAULT_FOCUS_PREFS
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw ? parseFocusPrefs(JSON.parse(raw)) : DEFAULT_FOCUS_PREFS
  } catch {
    return DEFAULT_FOCUS_PREFS
  }
}

let current: FocusPrefs | null = null
const listeners = new Set<() => void>()

export function getFocusPrefs(): FocusPrefs {
  current ??= read()
  return current
}

export function setFocusPrefs(patch: Partial<FocusPrefs>): void {
  current = parseFocusPrefs({ ...getFocusPrefs(), ...patch })
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Private mode or over quota: it still applies here, it just won't stick.
  }
  for (const l of listeners) l()
}

// Another tab changing them counts too.
function onStorage(e: StorageEvent) {
  if (e.key !== KEY) return
  current = read()
  for (const l of listeners) l()
}

export function subscribeFocusPrefs(listener: () => void): () => void {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}
