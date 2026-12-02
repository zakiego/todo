import { useCallback, useSyncExternalStore } from 'react'
import { roleOf, subscribeDrag, type DragRole } from '@/lib/drag'

// Whether this row is the one being dragged, the one it would land on, or
// neither. The snapshot is a string, so of a fifty-row list only the two rows
// whose answer changed re-render.
export function useDragRole(id: string): DragRole {
  const snapshot = useCallback(() => roleOf(id), [id])
  return useSyncExternalStore(subscribeDrag, snapshot, () => null)
}
