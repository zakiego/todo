import { useCallback, useState } from 'react'
import { readCollapsedGroups, withCollapsed, writeCollapsedGroups } from '@/lib/view-prefs'

/**
 * Which group sections are collapsed, persisted per view + group mode
 * ('today' × 'priority', 'project:<id>' × 'date', …). A group keeps its state
 * while it's off screen, so one that empties out comes back the way it was left.
 */
export function useCollapsedGroups(viewId: string, mode: string) {
  const storeId = `${viewId}:${mode}`
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(readCollapsedGroups(viewId, mode)),
  )
  // Reload when the screen switches views in place (project → project) or mode.
  const [loadedId, setLoadedId] = useState(storeId)
  if (loadedId !== storeId) {
    setLoadedId(storeId)
    setCollapsed(new Set(readCollapsedGroups(viewId, mode)))
  }

  // Every change works from the set so far, stores the result and shows it.
  const change = useCallback(
    (next: (prev: ReadonlySet<string>) => string[]) =>
      setCollapsed((prev) => {
        const keys = next(prev)
        writeCollapsedGroups(viewId, mode, keys)
        return new Set(keys)
      }),
    [viewId, mode],
  )

  const toggle = useCallback(
    (groupKey: string) => change((prev) => withCollapsed(prev, [groupKey], !prev.has(groupKey))),
    [change],
  )

  // Collapse all / Expand all over `groupKeys`, the outer groups on screen. The
  // sections inside them and any group off screen stay the way they were.
  const setAll = useCallback(
    (groupKeys: string[], collapse: boolean) => change((prev) => withCollapsed(prev, groupKeys, collapse)),
    [change],
  )

  return { collapsed, toggle, setAll }
}
