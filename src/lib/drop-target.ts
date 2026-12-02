// What dropping one task row on another means: the dragged task, with its own
// sub-tasks, becomes a sub-task of the row you hit. The rules mirror the
// server's set_parent and the editor's "Attach existing" picker: sub-tasks nest
// to any depth, so any open task can take it, a sub-task included. The one thing
// it can't go under is itself or anything already under it, which would close a
// cycle.
import type { Task } from './types'

/** Why a drop under the pointer wouldn't do anything. */
export type DropReason = 'self' | 'descendant' | 'same-parent' | 'closed'

/** The ghost's second line while hovering a row that can't take the task. */
export const DROP_HINT: Record<DropReason, string> = {
  self: "A task can't be its own sub-task",
  descendant: "A task can't go under its own sub-task",
  'same-parent': 'Already a sub-task of this one',
  closed: "That task is closed, so it can't take sub-tasks",
}

export type DropResult = { target: Task; reason: null } | { target: null; reason: DropReason | null }

/**
 * Resolve the row under the pointer into the task the drop would nest under.
 * `reason` is null with no row under the pointer at all; otherwise it says why
 * the drop is a no-op, which is what the ghost shows.
 */
export function resolveDrop(dragged: Task, over: Task | undefined, byId: ReadonlyMap<string, Task>): DropResult {
  if (!over) return { target: null, reason: null }
  if (over.id === dragged.id) return { target: null, reason: 'self' }
  if (isUnder(over, dragged.id, byId)) return { target: null, reason: 'descendant' }
  if (dragged.parentId === over.id) return { target: null, reason: 'same-parent' }
  if (over.completed) return { target: null, reason: 'closed' }
  return { target: over, reason: null }
}

// Whether `task` sits anywhere below `ancestorId`, found by walking up its
// parents. `seen` ends the walk in a cycle, which local state can hold for a
// moment (an Undo the server hasn't refused yet).
function isUnder(task: Task, ancestorId: string, byId: ReadonlyMap<string, Task>): boolean {
  const seen = new Set<string>()
  for (let id = task.parentId; id && !seen.has(id); id = byId.get(id)?.parentId ?? null) {
    if (id === ancestorId) return true
    seen.add(id)
  }
  return false
}
