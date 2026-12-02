import { useSyncExternalStore } from 'react'
import { getTimer, subscribeTimer, type TimerState } from '@/lib/timer'

/** This device's countdown Timer, if it has one. Change it through timer-actions. */
export function useTimer(): TimerState | null {
  return useSyncExternalStore(subscribeTimer, getTimer, () => null)
}
