// Tags service: the tag rows (name, color, scope), and what happens to the
// tasks and repeat rules that carry a tag when it's merged into another or
// deleted. Shared by the server functions and the MCP tools; every function is
// scoped to a userId. What a scope means and how a name finds its tag live in
// src/lib/tags.ts, shared with the client.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { projects, recurringRules, tags, taskTags, tasks } from '@/db/schema'
import type { TagRow } from '@/db/schema'
import type { Tag } from '@/lib/types'
import { PROJECT_COLOR_KEYS } from '@/lib/constants'
import { newId } from '@/lib/id'
import { buildProjectTree, withoutArchived } from '@/lib/project-tree'
import type { ProjectTree } from '@/lib/project-tree'
import { TAG_NAME_MAX, defaultTagColor, normTagName, resolveTagNames, tagKey } from '@/lib/tags'

// A name as typed: the spaces around it and one leading "#" don't count.
export const tagNameField = z
  .string()
  .refine((s) => normTagName(s).length > 0 && normTagName(s).length <= TAG_NAME_MAX, {
    message: `A tag name needs 1 to ${TAG_NAME_MAX} characters, not counting a leading #.`,
  })
  .describe(`A tag name, without the # (a leading one is dropped): 1 to ${TAG_NAME_MAX} characters.`)

const colorField = z
  .enum(PROJECT_COLOR_KEYS as [string, ...string[]])
  .describe('Color key: amber, orange, rose, violet, blue, cyan, emerald, lime, or slate.')

export const tagInput = z.strictObject({
  name: tagNameField,
  color: colorField.optional().describe('Color key. Defaults to a hue picked from the name.'),
  projectId: z
    .string()
    .nullable()
    .optional()
    .describe(
      'The project it belongs to: offered on that project and its sub-projects. Null or omitted for a ' +
        'universal tag, offered everywhere. Names are unique per scope.',
    ),
})

export const tagUpdateInput = z.strictObject({
  id: z.string(),
  name: tagNameField.optional(),
  color: colorField.optional(),
  projectId: z
    .string()
    .nullable()
    .optional()
    .describe('Move it to this project, or null to make it universal. Tasks keep it either way.'),
})

export type TagInput = z.infer<typeof tagInput>
export type TagUpdateInput = z.infer<typeof tagUpdateInput>

/** A tag with how many tasks carry it, and how many of those are still open. */
export interface TagWithCounts extends Tag {
  projectName: string | null
  count: number
  openCount: number
}

function toTag(row: TagRow): Tag {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    color: row.color,
    createdAt: row.createdAt.getTime(),
  }
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)

// created_at keeps whole seconds, so a new row says what a read of it will.
const nowSeconds = () => new Date(Math.floor(Date.now() / 1000) * 1000)

export async function listTags(db: DB, userId: string): Promise<Tag[]> {
  const rows = await db.select().from(tags).where(eq(tags.userId, userId))
  return rows.map(toTag).sort(byName)
}

// Every tag, most used first, with the scope's name for reading at a glance.
export async function listTagsWithCounts(db: DB, userId: string): Promise<TagWithCounts[]> {
  const [rows, counts, projectRows] = await Promise.all([
    db.select().from(tags).where(eq(tags.userId, userId)),
    db
      .select({
        tagId: taskTags.tagId,
        count: sql<number>`count(*)`,
        open: sql<number>`sum(case when ${tasks.completed} then 0 else 1 end)`,
      })
      .from(taskTags)
      .innerJoin(tasks, eq(tasks.id, taskTags.taskId))
      .where(eq(taskTags.userId, userId))
      .groupBy(taskTags.tagId),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.userId, userId)),
  ])
  const countOf = new Map(counts.map((c) => [c.tagId, c] as const))
  const projectName = new Map(projectRows.map((p) => [p.id, p.name] as const))
  return rows
    .map((row) => ({
      ...toTag(row),
      projectName: row.projectId ? (projectName.get(row.projectId) ?? null) : null,
      count: Number(countOf.get(row.id)?.count ?? 0),
      openCount: Number(countOf.get(row.id)?.open ?? 0),
    }))
    .sort((a, b) => b.count - a.count || byName(a, b))
}

// What resolving names needs: every tag the user has, and the projects the
// app shows (archived ones left out), so a name finds the tag the app would.
async function tagContext(
  db: DB,
  userId: string,
): Promise<{ all: TagRow[]; tree: ProjectTree<{ id: string; parentId: string | null }> }> {
  const [all, projectRows] = await Promise.all([
    db.select().from(tags).where(eq(tags.userId, userId)),
    db
      .select({ id: projects.id, parentId: projects.parentId, archived: projects.archived })
      .from(projects)
      .where(eq(projects.userId, userId))
      .orderBy(asc(projects.position)),
  ])
  return { all, tree: buildProjectTree(withoutArchived(projectRows)) }
}

export interface TagWrite {
  /** The tag ids to link, deduped, in order. */
  ids: string[]
  /** New universal tags some names asked for: insert them before the links. */
  created: TagRow[]
  /** Every tag in `ids`, by id. */
  byId: Map<string, TagRow>
}

/**
 * A task's or a rule's tags after a write. `ids` or `names` replace the whole
 * set (the app sends ids, MCP names; both together count as one set). Without
 * either, `add` names join the current set and `remove` names leave it. A name
 * finds its tag by resolveTagNames, and one nobody has becomes a new universal
 * tag; removing never makes one. Ids that aren't one of the user's tags are
 * dropped, not refused: a tag deleted elsewhere, or one whose create failed,
 * must not fail the write on every retry. The row the write returns shows
 * what stuck. Null when the write doesn't touch tags.
 */
export async function resolveTagWrite(
  db: DB,
  userId: string,
  opts: {
    ids?: string[]
    names?: string[]
    add?: string[]
    remove?: string[]
    current: string[]
    projectId: string | null
  },
): Promise<TagWrite | null> {
  const replacing = opts.ids !== undefined || opts.names !== undefined
  if (!replacing && !opts.add?.length && !opts.remove?.length) return null
  const { all, tree } = await tagContext(db, userId)
  const byId = new Map(all.map((t) => [t.id, t] as const))
  const current = opts.current.filter((id) => byId.has(id))
  let base: string[]
  let names: string[]
  if (replacing) {
    base = (opts.ids ?? []).filter((id) => byId.has(id))
    names = opts.names ?? []
  } else {
    const drop = new Set((opts.remove ?? []).map((n) => tagKey(normTagName(n))))
    base = current.filter((id) => !drop.has(tagKey(byId.get(id)!.name)))
    names = opts.add ?? []
  }
  const ids = new Set(base)
  const created: TagRow[] = []
  const carried = [...new Set([...current, ...base])]
  for (const r of resolveTagNames(names, { tags: all, tree, projectId: opts.projectId, current: carried })) {
    if (r.id) {
      ids.add(r.id)
      continue
    }
    const row: TagRow = {
      id: newId('tag'),
      userId,
      projectId: null,
      name: r.name,
      color: defaultTagColor(r.name),
      createdAt: nowSeconds(),
    }
    created.push(row)
    byId.set(row.id, row)
    ids.add(row.id)
  }
  return { ids: [...ids], created, byId }
}

// D1 binds at most 100 parameters a statement, and a tag row is six.
export function insertTagRows(db: DB, rows: TagRow[]): BatchItem<'sqlite'>[] {
  const out: BatchItem<'sqlite'>[] = []
  for (let i = 0; i < rows.length; i += 16) out.push(db.insert(tags).values(rows.slice(i, i + 16)))
  return out
}

// "in Acme", or "universal", for the messages that name a scope.
async function scopeLabel(db: DB, userId: string, projectId: string | null): Promise<string> {
  if (!projectId) return 'universal'
  const [p] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  return `in ${p?.name ?? 'that project'}`
}

async function assertProjectScope(db: DB, userId: string, projectId: string): Promise<void> {
  const [p] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!p) throw new Error(`Project not found: ${projectId}`)
}

type Scoped = { projectId: string | null; name: string }
const sameScopeAndName = (a: Scoped, b: Scoped) => a.projectId === b.projectId && tagKey(a.name) === tagKey(b.name)

/**
 * Create several tags in one go, each with the id the caller picked (the app
 * makes them optimistically). An id that already exists is the same create
 * sent again, and comes back as it is, so a retry is safe. A name its scope
 * already has is refused.
 */
export async function createTags(
  db: DB,
  userId: string,
  inputs: Array<TagInput & { id?: string }>,
): Promise<Tag[]> {
  const parsed = inputs.map(({ id, ...input }) => ({ ...tagInput.parse(input), id }))
  const given = parsed.flatMap((p) => (p.id ? [p.id] : []))
  const [all, taken] = await Promise.all([
    db.select().from(tags).where(eq(tags.userId, userId)),
    given.length ? db.select({ id: tags.id, userId: tags.userId }).from(tags).where(inArray(tags.id, given)) : [],
  ])
  const existing = new Map(all.map((t) => [t.id, t] as const))
  const scopes = [...new Set(parsed.flatMap((p) => (p.projectId ? [p.projectId] : [])))]
  await Promise.all(scopes.map((id) => assertProjectScope(db, userId, id)))
  const out: TagRow[] = []
  const fresh: TagRow[] = []
  for (const p of parsed) {
    const again = p.id ? existing.get(p.id) : undefined
    if (again) {
      out.push(again)
      continue
    }
    if (p.id && taken.some((t) => t.id === p.id)) throw new Error(`Tag id already in use: ${p.id}`)
    const name = normTagName(p.name)
    const row: TagRow = {
      id: p.id ?? newId('tag'),
      userId,
      projectId: p.projectId ?? null,
      name,
      color: p.color ?? defaultTagColor(name),
      createdAt: nowSeconds(),
    }
    if ([...all, ...fresh].some((t) => sameScopeAndName(t, row))) {
      throw new Error(`#${name} already exists ${await scopeLabel(db, userId, row.projectId)}.`)
    }
    fresh.push(row)
    out.push(row)
  }
  await runBatch(db, insertTagRows(db, fresh))
  return out.map(toTag)
}

export async function createTag(db: DB, userId: string, input: TagInput, id?: string): Promise<Tag> {
  const [tag] = await createTags(db, userId, [{ ...input, id }])
  return tag
}

async function getTagRow(db: DB, userId: string, id: string): Promise<TagRow> {
  const [row] = await db
    .select()
    .from(tags)
    .where(and(eq(tags.id, id), eq(tags.userId, userId)))
    .limit(1)
  if (!row) throw new Error(`Tag not found: ${id}`)
  return row
}

/**
 * Rename, recolor or move a tag to another scope: one row, so every task that
 * carries it follows. A name the target scope already has is refused (MCP's
 * rename_tag merges instead).
 */
export async function updateTag(db: DB, userId: string, input: TagUpdateInput): Promise<Tag> {
  const { id, ...rest } = tagUpdateInput.parse(input)
  const row = await getTagRow(db, userId, id)
  const next: TagRow = {
    ...row,
    name: rest.name !== undefined ? normTagName(rest.name) : row.name,
    color: rest.color ?? row.color,
    projectId: rest.projectId !== undefined ? rest.projectId : row.projectId,
  }
  if (next.projectId && next.projectId !== row.projectId) await assertProjectScope(db, userId, next.projectId)
  if (!sameScopeAndName(next, row)) {
    const others = await db.select().from(tags).where(eq(tags.userId, userId))
    if (others.some((t) => t.id !== id && sameScopeAndName(t, next))) {
      throw new Error(`There's already a #${next.name} ${await scopeLabel(db, userId, next.projectId)}.`)
    }
  }
  await runBatch(db, [
    ...(next.name !== row.name ? [touchTagged(db, userId, id)] : []),
    db
      .update(tags)
      .set({ name: next.name, color: next.color, projectId: next.projectId })
      .where(and(eq(tags.id, id), eq(tags.userId, userId))),
  ])
  return toTag(next)
}

// Bump updated_at on every task carrying a tag, for a write that changes the
// tag names those tasks show (a rename, a merge, a delete). The changes feed
// (/api/v1/changes) lists each task's tag names, so they count as its changes.
// Runs before the write in the same batch, while the links still exist.
function touchTagged(db: DB, userId: string, tagId: string): BatchItem<'sqlite'> {
  const carriers = db
    .select({ taskId: taskTags.taskId })
    .from(taskTags)
    .where(and(eq(taskTags.userId, userId), eq(taskTags.tagId, tagId)))
  return db
    .update(tasks)
    .set({ updatedAt: new Date() })
    .where(and(eq(tasks.userId, userId), inArray(tasks.id, carriers)))
}

// A rule's tag_ids with `from` swapped for `into` (null drops it), deduped,
// for every rule that has it.
function swapInRules(db: DB, userId: string, from: string, into: string | null): BatchItem<'sqlite'> {
  const ids = recurringRules.tagIds
  const has = sql`exists (select 1 from json_each(${ids}) where value = ${from})`
  const next =
    into === null
      ? sql`(select json_group_array(value) from json_each(${ids}) where value <> ${from})`
      : sql`(select json_group_array(distinct case when value = ${from} then ${into} else value end)
          from json_each(${ids}))`
  return db
    .update(recurringRules)
    .set({ tagIds: next })
    .where(and(eq(recurringRules.userId, userId), has))
}

/**
 * The statements that fold tag `from` into tag `into`: every task and rule
 * that carried `from` carries `into` (once), and `from` is gone. Builder
 * statements only, so they run in order inside a batch on either driver.
 */
export function mergeTagStatements(db: DB, userId: string, from: string, into: string): BatchItem<'sqlite'>[] {
  const carriesInto = db
    .select({ taskId: taskTags.taskId })
    .from(taskTags)
    .where(and(eq(taskTags.userId, userId), eq(taskTags.tagId, into)))
  return [
    touchTagged(db, userId, from),
    // A task with both keeps one link.
    db
      .delete(taskTags)
      .where(and(eq(taskTags.userId, userId), eq(taskTags.tagId, from), inArray(taskTags.taskId, carriesInto))),
    db
      .update(taskTags)
      .set({ tagId: into })
      .where(and(eq(taskTags.userId, userId), eq(taskTags.tagId, from))),
    swapInRules(db, userId, from, into),
    db.delete(tags).where(and(eq(tags.id, from), eq(tags.userId, userId))),
  ]
}

async function linkCount(db: DB, userId: string, tagId: string): Promise<number> {
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(taskTags)
    .where(and(eq(taskTags.userId, userId), eq(taskTags.tagId, tagId)))
  return Number(n)
}

/** Delete a tag: it comes off every task and repeat rule, and the tasks stay. */
export async function deleteTag(
  db: DB,
  userId: string,
  id: string,
): Promise<{ id: string; tag: string; removedFrom: number }> {
  const row = await getTagRow(db, userId, id)
  const removedFrom = await linkCount(db, userId, id)
  await runBatch(db, [
    touchTagged(db, userId, id),
    db.delete(taskTags).where(and(eq(taskTags.userId, userId), eq(taskTags.tagId, id))),
    swapInRules(db, userId, id, null),
    db.delete(tags).where(and(eq(tags.id, id), eq(tags.userId, userId))),
  ])
  return { id, tag: row.name, removedFrom }
}

// The one tag a name means, for the tools that take a name. The same name in
// several scopes is several tags, so that asks for the id.
async function tagByName(db: DB, userId: string, name: string, useId: string): Promise<TagRow> {
  const key = tagKey(normTagName(name))
  const [rows, projectRows] = await Promise.all([
    db.select().from(tags).where(eq(tags.userId, userId)),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.userId, userId)),
  ])
  const hits = rows.filter((t) => tagKey(t.name) === key)
  if (!hits.length) throw new Error(`No tag named #${normTagName(name)}.`)
  if (hits.length > 1) {
    const projectName = new Map(projectRows.map((p) => [p.id, p.name] as const))
    const scope = (t: TagRow) => (t.projectId ? (projectName.get(t.projectId) ?? t.projectId) : 'universal')
    const where = hits.map((t) => `${scope(t)} (${t.id})`)
    throw new Error(`#${hits[0].name} is a tag in more than one scope: ${where.join(', ')}. ${useId}`)
  }
  return hits[0]
}

/**
 * Rename a tag found by name (MCP's rename_tag). When its scope already has a
 * tag by the new name, the two merge: the tasks carrying the old one carry
 * that one instead, once.
 */
export async function renameTag(
  db: DB,
  userId: string,
  from: string,
  to: string,
): Promise<{ id: string; tag: string; tasksAffected: number; merged?: true }> {
  const name = normTagName(to)
  if (!name || name.length > TAG_NAME_MAX) {
    throw new Error(`A tag name needs 1 to ${TAG_NAME_MAX} characters, not counting a leading #.`)
  }
  const source = await tagByName(db, userId, from, 'Rename it by id with update_tag.')
  const tasksAffected = await linkCount(db, userId, source.id)
  const [target] = await db
    .select()
    .from(tags)
    .where(
      and(
        eq(tags.userId, userId),
        source.projectId ? eq(tags.projectId, source.projectId) : sql`${tags.projectId} is null`,
        sql`lower(${tags.name}) = ${tagKey(name)}`,
        sql`${tags.id} <> ${source.id}`,
      ),
    )
    .limit(1)
  if (target) {
    await runBatch(db, mergeTagStatements(db, userId, source.id, target.id))
    return { id: target.id, tag: target.name, tasksAffected, merged: true }
  }
  await runBatch(db, [
    touchTagged(db, userId, source.id),
    db.update(tags).set({ name }).where(and(eq(tags.id, source.id), eq(tags.userId, userId))),
  ])
  return { id: source.id, tag: name, tasksAffected }
}

/** Delete the tag a name means (MCP's delete_tag with a name). */
export async function deleteTagByName(
  db: DB,
  userId: string,
  name: string,
): Promise<{ id: string; tag: string; removedFrom: number }> {
  const row = await tagByName(db, userId, name, 'Delete it by id.')
  return deleteTag(db, userId, row.id)
}
