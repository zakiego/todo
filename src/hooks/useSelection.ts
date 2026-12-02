import { useSyncExternalStore } from 'react'
import { getSelection, subscribeSelection } from '@/lib/selection'

// The tasks picked for a bulk edit, and whether the list is in that mode.
export function useSelection() {
  return useSyncExternalStore(subscribeSelection, getSelection, getSelection)
}
