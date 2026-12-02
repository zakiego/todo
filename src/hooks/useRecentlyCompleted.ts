import { useSyncExternalStore } from 'react'
import { getCompleted, subscribeCompleted, type Grace } from '@/lib/recently-completed'

// Tasks in their post-tick grace period (src/lib/recently-completed.ts). Screens
// that hide closed tasks pass this to withGrace() so a ticked row lingers.
export function useRecentlyCompleted(): ReadonlyMap<string, Grace> {
  return useSyncExternalStore(subscribeCompleted, getCompleted, getCompleted)
}
