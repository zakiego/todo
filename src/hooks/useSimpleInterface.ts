import { useSyncExternalStore } from 'react'
import { isSimpleInterface, subscribeInterface } from '@/lib/interface'

/** Whether this device uses the Simple interface. Change it with setInterface. */
export function useSimpleInterface(): boolean {
  return useSyncExternalStore(subscribeInterface, isSimpleInterface, () => false)
}
