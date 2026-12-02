// Projects (lists) service, the shared CRUD layer used by both server functions
// and MCP tools. Every function is scoped to a userId.
import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { projects, recurringRules, tags, tasks } from '@/db/schema'
import type { ProjectRow } from '@/db/schema'
import type { Project } from '@/lib/types'
import { PROJECT_COLOR_KEYS, PROJECT_NAME_MAX } from '@/lib/constants'
import { newId } from '@/lib/id'
import { buildProjectTree, subtreeIds, withoutArchived } from '@/lib/project-tree'
import { tagKey } from '@/lib/tags'
import { mergeTagStatements } from './tags'
import { tombstoneStatement } from './tombstones'

const colorField = z
  .enum(PROJECT_COLOR_KEYS as [string, ...string[]])
  .describe('Accent color key: amber, orange, rose, violet, blue, cyan, emerald, lime, or slate.')

export const projectInput = z.strictObject({
  name: z.string().trim().min(1).max(PROJECT_NAME_MAX).describe('Project name.'),
  color: colorField.optional(),
  icon: z.string().max(40).optional().describe('"" (initial), "emoji:🎯", or "lucide:target".'),
  parentId: z
    .string()
    .nullable()
    .optional()
    .describe('Create it as a sub-project of this project id (any depth). Omit or null for a top-level project.'),
})

export const projectUpdateInput = z.strictObject({
  id: z.string(),
  name: z.string().trim().min(1).max(PROJECT_NAME_MAX).optional(),
  color: colorField.optional(),
  icon: z.string().max(40).optional(),
  archived: z.boolean().optional(),
  parentId: z
    .string()
    .nullable()
    .optional()
    .describe(
      'Move it under this project id (its own sub-projects come along), or null to move it to the top level. ' +
        "A project can't go under itself or one of its own sub-projects.",
    ),
})

export type ProjectInput = z.infer<typeof projectInput>
export type ProjectUpdateInput = z.infer<typeof projectUpdateInput>

function toProject(row: ProjectRow, activeCount: number): Project {
  return {
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    color: row.color,
    icon: row.icon,
    archived: row.archived,
    position: row.position,
    activeCount,
  }
}

// Count of incomplete tasks per project (for sidebar badges). Grouped over all
// the user's tasks, so it runs alongside the project read instead of after it.
async function activeCounts(db: DB, userId: string, projectId?: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ projectId: tasks.projectId, c: sql<number>`count(*)` })
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, userId),
        eq(tasks.completed, false),
        projectId ? eq(tasks.projectId, projectId) : isNotNull(tasks.projectId),
      ),
    )
    .groupBy(tasks.projectId)
  const map = new Map<string, number>()
  for (const r of rows) if (r.projectId) map.set(r.projectId, Number(r.c))
  return map
}

export async function listProjects(
  db: DB,
  userId: string,
  opts: { includeArchived?: boolean } = {},
): Promise<Project[]> {
  // An archived project's sub-projects go with it, so the filter needs the whole
  // tree rather than a WHERE on the flag.
  const [rows, counts] = await Promise.all([
    db.select().from(projects).where(eq(projects.userId, userId)).orderBy(asc(projects.position)),
    activeCounts(db, userId),
  ])
  return (opts.includeArchived ? rows : withoutArchived(rows)).map((r) => toProject(r, counts.get(r.id) ?? 0))
}

export async function getProject(db: DB, userId: string, id: string): Promise<Project | null> {
  const [[row], counts] = await Promise.all([
    db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.userId, userId)))
      .limit(1),
    activeCounts(db, userId, id),
  ])
  if (!row) return null
  return toProject(row, counts.get(id) ?? 0)
}

// True if the project exists and belongs to the user, cheaper than getProject
// (skips the active-count query).
export async function projectExists(db: DB, userId: string, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.userId, userId)))
    .limit(1)
  return !!row
}

// Guard for writes that reference a project: a task or rule pointing at a
// non-existent project is invisible to every project view, so reject the id
// instead of storing a dangling reference.
export async function assertProject(db: DB, userId: string, id: string): Promise<void> {
  if (!(await projectExists(db, userId, id))) throw new Error(`Project not found: ${id}`)
}

// Guard for placing a project under another: the parent must be one of the
// user's projects, and not the moving project itself or one of its sub-projects.
// Either would make a cycle, which no list could show as a tree. Archived
// projects count too: a loop through one is still a loop.
async function assertParentProject(db: DB, userId: string, parentId: string, movingId?: string): Promise<void> {
  const rows = await db
    .select({ id: projects.id, parentId: projects.parentId })
    .from(projects)
    .where(eq(projects.userId, userId))
  const tree = buildProjectTree(rows)
  if (!tree.byId.has(parentId)) throw new Error(`Project not found: ${parentId}`)
  if (movingId === parentId) throw new Error("A project can't be its own parent.")
  if (movingId && subtreeIds(tree, movingId).has(parentId)) {
    throw new Error("Can't nest a project under one of its own sub-projects.")
  }
}

// The project's id plus its sub-projects' at any depth, which is what its page
// shows. Archived sub-projects are left out, as they are in the app.
export async function projectSubtreeIds(db: DB, userId: string, id: string): Promise<string[]> {
  const rows = await db
    .select({ id: projects.id, parentId: projects.parentId })
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(projects.archived, false)))
  return [...subtreeIds(buildProjectTree(rows), id)]
}

// A create sent again with the id it was made with (a retry after the
// response got lost) gets the project back as it is, at the position it got
// the first time. The same id on someone else's project is refused. Null
// when the id is new.
async function retriedProject(db: DB, userId: string, id: string): Promise<Project | null> {
  const [row] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, id)).limit(1)
  if (!row) return null
  if (row.userId !== userId) throw new Error(`Project id already in use: ${id}`)
  return getProject(db, userId, id)
}

// `id` lets the web app's TanStack DB collection pass its client-generated id so
// an optimistic row keeps a stable key through server confirmation. MCP callers
// omit it and get a fresh server id. Sent again with the same id, it answers with
// the project already made.
export async function createProject(
  db: DB,
  userId: string,
  input: ProjectInput,
  id?: string,
): Promise<Project> {
  const data = projectInput.parse(input)
  if (id) {
    const again = await retriedProject(db, userId, id)
    if (again) return again
  }
  const parentId = data.parentId ?? null
  const [[{ max } = { max: 0 }]] = await Promise.all([
    db
      .select({ max: sql<number>`coalesce(max(${projects.position}), 0)` })
      .from(projects)
      .where(eq(projects.userId, userId)),
    parentId !== null ? assertParentProject(db, userId, parentId) : undefined,
  ])
  const now = new Date()
  const row: ProjectRow = {
    id: id ?? newId('proj'),
    userId,
    parentId,
    name: data.name,
    color: data.color ?? 'slate',
    icon: data.icon ?? '',
    archived: false,
    position: Number(max) + 1,
    createdAt: now,
    updatedAt: now,
  }
  try {
    await db.insert(projects).values(row)
  } catch (e) {
    // Two sends of one create can overlap, the first still running when its
    // retry lands. The send that lost finds the winner's project.
    const again = id ? await getProject(db, userId, id) : null
    if (again) return again
    throw e
  }
  return toProject(row, 0)
}

export async function updateProject(
  db: DB,
  userId: string,
  input: ProjectUpdateInput,
): Promise<Project> {
  const { id, ...rest } = projectUpdateInput.parse(input)
  if (typeof rest.parentId === 'string') await assertParentProject(db, userId, rest.parentId, id)
  const patch: Partial<ProjectRow> = {}
  if (rest.name !== undefined) patch.name = rest.name
  if (rest.color !== undefined) patch.color = rest.color
  if (rest.icon !== undefined) patch.icon = rest.icon
  if (rest.archived !== undefined) patch.archived = rest.archived
  if (rest.parentId !== undefined) patch.parentId = rest.parentId
  if (Object.keys(patch).length) {
    const now = new Date()
    patch.updatedAt = now
    await runBatch(db, [
      ...(patch.name !== undefined ? [touchRenamedProjectTasks(db, userId, id, patch.name, now)] : []),
      db.update(projects).set(patch).where(and(eq(projects.id, id), eq(projects.userId, userId))),
    ])
  }
  const project = await getProject(db, userId, id)
  if (!project) throw new Error('Project not found')
  return project
}

// Bump updated_at on every task in a project whose name is changing. The
// changes feed (/api/v1/changes) shows each task's projectName, so a rename
// counts as a change to all of them, sub-tasks and finished ones included
// (the feed reads each row's own project_id). The name check means a save
// that keeps the name, which the edit dialog sends every time, leaves them
// alone. Runs before the project write in the same batch, so the check
// still sees the old name.
function touchRenamedProjectTasks(db: DB, userId: string, id: string, name: string, now: Date): BatchItem<'sqlite'> {
  const renamed = db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.userId, userId), ne(projects.name, name)))
  return db
    .update(tasks)
    .set({ updatedAt: now })
    .where(and(eq(tasks.userId, userId), inArray(tasks.projectId, renamed)))
}

/** A tag a project delete moved to another scope. */
export interface TagMove {
  id: string
  projectId: string | null
}

/** A tag a project delete folded into the one by the same name a scope up: `from` is gone. */
export interface TagMerge {
  from: string
  into: string
}

// Delete a project; its tasks and recurring-rule templates fall back to the
// Inbox (projectId = null) rather than being destroyed or left dangling. Its
// sub-projects move up one level, to its own parent (or the top level), and so
// do its tags: to the nearest project above it, or universal. A tag whose name
// is taken there already merges into that one. What happened to the tags comes
// back, so the app can do exactly the same.
export async function deleteProject(
  db: DB,
  userId: string,
  id: string,
): Promise<{ id: string; tagMoves: TagMove[]; tagMerges: TagMerge[] }> {
  const [projectRows, tagRows] = await Promise.all([
    db.select({ id: projects.id, parentId: projects.parentId }).from(projects).where(eq(projects.userId, userId)),
    db.select().from(tags).where(eq(tags.userId, userId)),
  ])
  const tree = buildProjectTree(projectRows)
  const row = tree.byId.get(id)
  const target = tree.parentOf.get(id) ?? null
  const tagMoves: TagMove[] = []
  const tagMerges: TagMerge[] = []
  const tagWrites: BatchItem<'sqlite'>[] = []
  for (const t of tagRows.filter((t) => t.projectId === id)) {
    const same = tagRows.find((o) => o.projectId === target && tagKey(o.name) === tagKey(t.name))
    if (same) {
      tagMerges.push({ from: t.id, into: same.id })
      tagWrites.push(...mergeTagStatements(db, userId, t.id, same.id))
    } else {
      tagMoves.push({ id: t.id, projectId: target })
      tagWrites.push(db.update(tags).set({ projectId: target }).where(and(eq(tags.id, t.id), eq(tags.userId, userId))))
    }
  }
  const now = new Date()
  await runBatch(db, [
    ...tagWrites,
    db
      .update(tasks)
      .set({ projectId: null, updatedAt: now })
      .where(and(eq(tasks.userId, userId), eq(tasks.projectId, id))),
    db
      .update(recurringRules)
      .set({ projectId: null })
      .where(and(eq(recurringRules.userId, userId), eq(recurringRules.projectId, id))),
    db
      .update(projects)
      .set({ parentId: row?.parentId ?? null, updatedAt: now })
      .where(and(eq(projects.userId, userId), eq(projects.parentId, id))),
    tombstoneStatement(db, userId, 'project', [id], now),
    db.delete(projects).where(and(eq(projects.id, id), eq(projects.userId, userId))),
  ])
  return { id, tagMoves, tagMerges }
}

// Every position in one statement, so the order lands whole or not at all.
// The ids go in as one JSON parameter (the same `in` clause as `inIds`, written
// out because tasks.ts imports this file), and each project takes its index in
// the list (the last one, for an id listed twice). Ids that aren't the user's
// projects are skipped. A reorder leaves updated_at alone: position isn't in
// the changes feed.
export async function reorderProjects(
  db: DB,
  userId: string,
  orderedIds: string[],
): Promise<Project[]> {
  if (orderedIds.length) {
    const ids = JSON.stringify(orderedIds)
    await db
      .update(projects)
      .set({ position: sql`(select max(j.key) from json_each(${ids}) j where j.value = ${projects.id})` })
      .where(and(eq(projects.userId, userId), sql`${projects.id} in (select value from json_each(${ids}))`))
  }
  return listProjects(db, userId, { includeArchived: false })
}
