// Cross-row task fields, derived on the client from the whole task list. A write
// only ever touches its own row (the server's response for that row), so fields
// that depend on *other* rows would go stale without a refetch. Deriving them
// here on every read keeps them right instantly, with no extra round trip:
//
//   parentId     null when the parent is gone (the server orphans children)
//   projectId    a sub-task's is its top-level task's (locked to it server-side)
//   blockedBy    drops ids of tasks that no longer exist
//   blocks       ids of the tasks whose blockedBy holds this one
//   blocked      true while any blocker is still unclosed (same rule as `enrich`)
//   openBlockers how many of them are, once that's not all of them
//   childTotal   direct sub-tasks, and childDone the closed ones among them
//   related      drops ids of tasks that no longer exist (a write already set
//                both sides of a link, so there's nothing to fill in)
//
// Rows whose derived fields already match are returned as-is.
import { isClosedStatus } from './constants'
import type { Task } from './types'

export function deriveRelations(tasks: Task[]): Task[] {
  const byId = new Map<string, Task>()
  for (const t of tasks) byId.set(t.id, t)

  const blocks = new Map<string, string[]>()
  const children = new Map<string, { total: number; done: number }>()
  for (const t of tasks) {
    if (t.parentId && byId.has(t.parentId)) {
      const c = children.get(t.parentId) ?? { total: 0, done: 0 }
      c.total++
      // `completed` covers done and cancelled alike, as it does on the server.
      if (t.completed) c.done++
      children.set(t.parentId, c)
    }
    for (const id of t.blockedBy) {
      if (byId.has(id)) blocks.set(id, [...(blocks.get(id) ?? []), t.id])
    }
  }

  return tasks.map((t) => {
    const parent = t.parentId ? byId.get(t.parentId) : undefined
    const blockedBy = t.blockedBy.filter((id) => byId.has(id))
    const related = t.related.filter((id) => byId.has(id))
    const kids = children.get(t.id) ?? { total: 0, done: 0 }
    const openBlockers = blockedBy.filter((id) => !isClosedStatus(byId.get(id)!.status)).length
    const next = {
      parentId: parent ? parent.id : null,
      projectId: parent ? topOf(t, byId).projectId : t.projectId,
      blockedBy: blockedBy.length === t.blockedBy.length ? t.blockedBy : blockedBy,
      blocks: blocks.get(t.id) ?? [],
      blocked: openBlockers > 0,
      // Unset while it's all of them, so the usual row stays the same object.
      openBlockers: openBlockers < blockedBy.length ? openBlockers : undefined,
      childTotal: kids.total,
      childDone: kids.done,
      related: related.length === t.related.length ? t.related : related,
    }
    const same =
      next.parentId === t.parentId &&
      next.projectId === t.projectId &&
      next.blockedBy === t.blockedBy &&
      sameIds(next.blocks, t.blocks) &&
      next.blocked === t.blocked &&
      next.openBlockers === t.openBlockers &&
      next.childTotal === t.childTotal &&
      next.childDone === t.childDone &&
      next.related === t.related
    return same ? t : { ...t, ...next }
  })
}

// The top of a sub-task's chain: its parent, that one's parent, and so on up to
// a task with no parent (or whose parent is gone). `seen` ends the walk in a
// cycle, which local state can hold for a moment: an Undo applies before the
// server gets the chance to refuse it.
function topOf(t: Task, byId: ReadonlyMap<string, Task>): Task {
  const seen = new Set<string>()
  let top = t
  while (!seen.has(top.id)) {
    seen.add(top.id)
    const up = top.parentId ? byId.get(top.parentId) : undefined
    if (!up) break
    top = up
  }
  return top
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}
