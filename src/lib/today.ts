// Today's date, for whatever on screen depends on it: the Today list, the
// badge, a row's "Tomorrow". Read once at render, a page left open overnight
// (an installed app, a desktop tab) would keep yesterday's until something
// else re-rendered it. This wakes its readers at local midnight, and again
// whenever the page comes back into view, since a hidden tab's or a suspended
// app's timers run late or not at all.
import { todayISO } from './date'

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined

/** Milliseconds from `now` to the next local midnight. */
export function msUntilMidnight(now: Date = new Date()): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return midnight.getTime() - now.getTime()
}

// Readers compare the date they rendered with getToday() and only re-render
// when it changed, so waking them early or for nothing costs next to nothing.
// A timer that fires a moment early just sets itself again for the rest.
function wake() {
  for (const l of listeners) l()
  schedule()
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(wake, msUntilMidnight())
}

export function subscribeToday(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    schedule()
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    clearTimeout(timer)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake)
  }
}

// Read fresh every time rather than cached: a "YYYY-MM-DD" string compares by
// value, so React sees no change until the date really turns over, and there's
// no cached copy to go stale.
export function getToday(): string {
  return todayISO()
}
