import { useSyncExternalStore } from 'react'
import { DEFAULT_FOCUS_PREFS, getFocusPrefs, subscribeFocusPrefs, type FocusPrefs } from '@/lib/focus-prefs'

/** This device's Focus timer preferences. Change them with setFocusPrefs. */
export function useFocusPrefs(): FocusPrefs {
  return useSyncExternalStore(subscribeFocusPrefs, getFocusPrefs, () => DEFAULT_FOCUS_PREFS)
}
