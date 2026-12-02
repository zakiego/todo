import { useSyncExternalStore } from 'react'
import { getToday, subscribeToday } from '@/lib/today'

// Today's "YYYY-MM-DD" for rendering, moving on at local midnight and when the
// page comes back into view (src/lib/today.ts). An event handler or a mutation
// that needs the date at the moment of the action calls todayISO() instead.
export function useToday(): string {
  return useSyncExternalStore(subscribeToday, getToday, getToday)
}
