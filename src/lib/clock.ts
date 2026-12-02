// One clock for everything that shows a running timer: the Focus ring, the top
// bar's pill, the sidebar, the tab title. It ticks just past each whole second,
// so every display turns over together, and only while something is watching.
import { useSyncExternalStore } from 'react'

let now = Date.now()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined

function tick() {
  now = Date.now()
  for (const l of listeners) l()
  schedule()
}

// A few ms past the next whole second, so the reading lands on the new second
// rather than a hair before it.
function schedule() {
  timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    now = Date.now()
    schedule()
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) clearTimeout(timer)
  }
}

const idle = () => () => {}
const read = () => now

/**
 * The time now, re-rendering every second while `active`. Inactive, it keeps
 * whatever it last read and costs nothing.
 */
export function useNow(active = true): number {
  return useSyncExternalStore(active ? subscribe : idle, read, read)
}
