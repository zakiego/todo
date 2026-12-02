// Build the task hierarchy (sub-tasks, any depth) from the flat task list, with
// the same walker the projects use (src/lib/project-tree.ts), so `subtreeIds`
// and `ancestorsOf` work on it too. A task whose parentId points at a task that
// isn't in the set (e.g. a parent just deleted, or filtered out) is treated as
// top-level so it never silently disappears, and so is one caught in a cycle.
// Input order is preserved among siblings: callers pass agenda-sorted tasks, so
// children inherit that order.
import { buildProjectTree } from './project-tree'
import type { ProjectTree } from './project-tree'
import type { Task } from './types'

export type TaskTree = ProjectTree<Task> & {
  /** Every task, unchanged (as passed in). */
  all: Task[]
  /** Top-level tasks (no parent, or a dangling/orphaned parentId). */
  topLevel: Task[]
}

export function buildTaskTree(tasks: Task[]): TaskTree {
  const tree = buildProjectTree(tasks)
  const topLevel = tree.rows.filter((r) => r.depth === 0).map((r) => r.project)
  return { ...tree, all: tasks, topLevel }
}
