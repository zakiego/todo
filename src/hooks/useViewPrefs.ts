import { useCallback, useSyncExternalStore } from 'react'
import {
  DEFAULT_VIEW_PREFS,
  getViewPrefs,
  isDefaultViewPrefs,
  setViewPrefs,
  subscribeViewPrefs,
  type ViewPrefs,
} from '@/lib/view-prefs'

/**
 * A view's grouping/sorting preferences, persisted per `viewId`
 * ('today', 'upcoming', 'all', 'project:<id>'). Every reader of the same view
 * sees a change at once.
 */
export function useViewPrefs(viewId: string) {
  const prefs = useSyncExternalStore(
    subscribeViewPrefs,
    () => getViewPrefs(viewId),
    () => DEFAULT_VIEW_PREFS,
  )

  const update = useCallback(
    (patch: Partial<ViewPrefs>) => setViewPrefs(viewId, { ...getViewPrefs(viewId), ...patch }),
    [viewId],
  )

  const reset = useCallback(() => setViewPrefs(viewId, DEFAULT_VIEW_PREFS), [viewId])

  return { prefs, update, reset, isCustom: !isDefaultViewPrefs(prefs) }
}
