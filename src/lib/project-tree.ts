// Build the project hierarchy (sub-projects, any depth) from the flat project
// list. Shared by the client (sidebar, Browse, pickers, the project page) and
// the services (parent validation, subtree task filters), so both walk the tree
// the same way. It only needs an id and a parentId, so the task hierarchy
// (sub-tasks, src/lib/task-tree.ts) is built with it too. A project whose
// parent isn't in the set (archived, deleted, or filtered out) is treated as
// top-level so it never silently disappears. Input order is preserved among
// siblings: callers pass projects by position.

export interface ProjectNode {
  id: string
  parentId: string | null
}

export interface ProjectTreeRow<P extends ProjectNode> {
  project: P
  /** 0 for a top-level project, 1 for its sub-projects, and so on. */
  depth: number
  hasChildren: boolean
}

export interface ProjectTree<P extends ProjectNode> {
  /** Every project, depth-first: each one is followed by its sub-projects. */
  rows: ProjectTreeRow<P>[]
  /** id → project. */
  byId: Map<string, P>
  /** parentId → its direct sub-projects, in input order. */
  childrenByParent: Map<string, P[]>
  /** id → the parent it sits under in `rows` (null at the top level). */
  parentOf: Map<string, string | null>
}

export function buildProjectTree<P extends ProjectNode>(projects: P[]): ProjectTree<P> {
  const byId = new Map<string, P>()
  for (const p of projects) byId.set(p.id, p)
  const claimed = new Map<string, P[]>()
  for (const p of projects) {
    if (p.parentId && p.parentId !== p.id && byId.has(p.parentId)) {
      const arr = claimed.get(p.parentId) ?? []
      arr.push(p)
      claimed.set(p.parentId, arr)
    }
  }

  const rows: ProjectTreeRow<P>[] = []
  const childrenByParent = new Map<string, P[]>()
  const parentOf = new Map<string, string | null>()
  const visit = (p: P, parentId: string | null, depth: number) => {
    parentOf.set(p.id, parentId)
    const row = { project: p, depth, hasChildren: false }
    rows.push(row)
    for (const c of claimed.get(p.id) ?? []) {
      // Only reachable inside a cycle: the project is already listed.
      if (parentOf.has(c.id)) continue
      row.hasChildren = true
      const arr = childrenByParent.get(p.id) ?? []
      arr.push(c)
      childrenByParent.set(p.id, arr)
      visit(c, p.id, depth + 1)
    }
  }
  for (const p of projects) {
    if (!p.parentId || p.parentId === p.id || !byId.has(p.parentId)) visit(p, null, 0)
  }
  // Projects in a cycle (bad data) are never reached from the top level. List
  // them as top-level instead of hiding them, so they can still be moved.
  for (const p of projects) if (!parentOf.has(p.id)) visit(p, null, 0)

  return { rows, byId, childrenByParent, parentOf }
}

/** The project's id plus the ids of all its sub-projects, at any depth. */
export function subtreeIds<P extends ProjectNode>(tree: ProjectTree<P>, id: string): Set<string> {
  const ids = new Set([id])
  const stack = [id]
  while (stack.length) {
    for (const c of tree.childrenByParent.get(stack.pop()!) ?? []) {
      ids.add(c.id)
      stack.push(c.id)
    }
  }
  return ids
}

/** The project's ancestors, top-level first (empty for a top-level project). */
export function ancestorsOf<P extends ProjectNode>(tree: ProjectTree<P>, id: string): P[] {
  const out: P[] = []
  for (let p = tree.parentOf.get(id); p; p = tree.parentOf.get(p)) out.unshift(tree.byId.get(p)!)
  return out
}

/** Per-project counts where each project's count also includes its sub-projects'. */
export function rollUpCounts<P extends ProjectNode>(
  tree: ProjectTree<P>,
  counts: Map<string, number>,
): Map<string, number> {
  const total = new Map(counts)
  // Bottom-up: in reverse depth-first order every sub-project comes before its
  // parent, so its total is final by the time it's added to the parent's.
  for (let i = tree.rows.length - 1; i >= 0; i--) {
    const id = tree.rows[i].project.id
    const parent = tree.parentOf.get(id)
    const n = total.get(id) ?? 0
    if (parent && n) total.set(parent, (total.get(parent) ?? 0) + n)
  }
  return total
}

/** The rows left on screen when the projects in `collapsed` hide their sub-projects. */
export function visibleRows<P extends ProjectNode>(
  tree: ProjectTree<P>,
  collapsed: ReadonlySet<string>,
): ProjectTreeRow<P>[] {
  const out: ProjectTreeRow<P>[] = []
  // Depth of the collapsed project whose sub-projects are being skipped.
  let hideBelow = Infinity
  for (const row of tree.rows) {
    if (row.depth > hideBelow) continue
    hideBelow = collapsed.has(row.project.id) ? row.depth : Infinity
    out.push(row)
  }
  return out
}

/**
 * The projects the app lists: not archived, and not under an archived project at
 * any depth, so archiving a project puts its sub-projects away with it. Order is
 * kept. A parent that isn't in the set doesn't hide anything.
 */
export function withoutArchived<P extends ProjectNode & { archived: boolean }>(projects: P[]): P[] {
  const byId = new Map(projects.map((p) => [p.id, p] as const))
  const hidden = new Map<string, boolean>()
  const isHidden = (p: P): boolean => {
    const known = hidden.get(p.id)
    if (known !== undefined) return known
    // Settled as visible first, so a cycle (bad data) ends the walk.
    hidden.set(p.id, false)
    const parent = p.parentId ? byId.get(p.parentId) : undefined
    const out = p.archived || (parent !== undefined && isHidden(parent))
    hidden.set(p.id, out)
    return out
  }
  return projects.filter((p) => !isHidden(p))
}
