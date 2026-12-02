// Mindmaps: the user's maps, each a title in the centre and the ideas branching
// off it (src/lib/mindmap-tree.ts), kept apart from the tasks. The app saves a
// map whole and the last save wins; MCP and the assistant change parts of one
// by id instead, written only over the copy they read.
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { mindmaps } from '@/db/schema'
import { MINDMAP_DEPTH_MAX, MINDMAP_NODES_MAX, MINDMAP_TEXT_MAX, MINDMAP_TITLE_MAX } from '@/lib/constants'
import {
  countNodes,
  depthOf,
  findNode,
  fromOutline,
  insertNode,
  mindmapPreview,
  moveNode,
  NODE_ID_RE,
  normalizeNodes,
  removeNode,
  ROOT_ID,
  tidyText,
  updateNode,
  type MindNode,
} from '@/lib/mindmap-tree'

const id = z
  .string()
  .regex(/^mm_[a-z0-9]{1,40}$/, 'Expected a mindmap id like mm_…')
  .describe('The mindmap\'s id ("mm_…"), from list_mindmaps.')
const title = z.string().max(MINDMAP_TITLE_MAX).describe('The idea in the centre, which is the map\'s title. "" leaves it untitled.')
const nodeId = z.string().regex(NODE_ID_RE, 'Expected an idea id like n_…')
const text = z.string().max(MINDMAP_TEXT_MAX)
const outline = z
  .string()
  .max(MINDMAP_NODES_MAX * (MINDMAP_TEXT_MAX + 40))
  .describe('An indented list, one idea per line, two spaces per level: "- Goals\\n  - Ship v1\\n- Risks".')

const nodeSchema: z.ZodType<MindNode> = z.lazy(() =>
  z.strictObject({
    id: nodeId,
    text,
    children: z.array(nodeSchema).max(MINDMAP_NODES_MAX),
    collapsed: z.boolean().optional(),
  }),
)
const nodes = z.array(nodeSchema).max(MINDMAP_NODES_MAX)

export const mindmapIdInput = z.strictObject({ id })

export const mindmapCreateInput = z.strictObject({
  id: id.optional().describe('Leave it out: one is made.'),
  title: title.optional(),
  outline: outline.optional().describe('The ideas it starts with, as an indented list. Leave it out for an empty map.'),
})
export type MindmapCreateInput = z.infer<typeof mindmapCreateInput>

/** The app's save: the whole map. */
export const mindmapSaveInput = z.strictObject({ id, title, nodes })
export type MindmapSaveInput = z.infer<typeof mindmapSaveInput>

export interface Mindmap {
  id: string
  title: string
  nodes: MindNode[]
  createdAt: number
  /** When it was last changed (epoch ms). */
  updatedAt: number
}

/** A map in a list: its first-level ideas in a line, and how many ideas it holds. */
export interface MindmapSummary {
  id: string
  title: string
  preview: string
  nodeCount: number
  createdAt: number
  updatedAt: number
}

type Row = typeof mindmaps.$inferSelect

function readNodes(raw: string): MindNode[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as MindNode[]) : []
  } catch {
    return []
  }
}

const toMindmap = (r: Row): Mindmap => ({
  id: r.id,
  title: r.title,
  nodes: readNodes(r.nodes),
  createdAt: r.createdAt.getTime(),
  updatedAt: r.updatedAt.getTime(),
})

export function summaryOf(m: Mindmap): MindmapSummary {
  return {
    id: m.id,
    title: m.title,
    preview: mindmapPreview(m.nodes),
    nodeCount: countNodes(m.nodes),
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  }
}

const mine = (userId: string, mapId: string) => and(eq(mindmaps.userId, userId), eq(mindmaps.id, mapId))

const newMindmapId = () => `mm_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`

/**
 * The tree as it's stored: tidied, each idea cut to the longest the app can
 * save (an outline line from MCP can run longer), and checked against the
 * limits. Throws on too many ideas, too deep a tree or an id used twice.
 */
export function checkNodes(list: MindNode[]): MindNode[] {
  const tidy = (ns: MindNode[]): MindNode[] =>
    ns.map((n) => ({ ...n, text: tidyText(n.text).slice(0, MINDMAP_TEXT_MAX), children: tidy(n.children) }))
  const out = normalizeNodes(tidy(list))
  const count = countNodes(out)
  if (count > MINDMAP_NODES_MAX) throw new Error(`A mindmap holds at most ${MINDMAP_NODES_MAX} ideas; this has ${count}.`)
  if (depthOf(out) > MINDMAP_DEPTH_MAX) throw new Error(`Ideas go at most ${MINDMAP_DEPTH_MAX} levels deep.`)
  const seen = new Set<string>([ROOT_ID])
  const walk = (ns: MindNode[]) => {
    for (const n of ns) {
      if (seen.has(n.id)) throw new Error(`The idea id ${n.id} is used twice.`)
      seen.add(n.id)
      walk(n.children)
    }
  }
  walk(out)
  return out
}

/** Every map, the last changed first. */
export async function listMindmaps(db: DB, userId: string): Promise<MindmapSummary[]> {
  const rows = await db
    .select()
    .from(mindmaps)
    .where(eq(mindmaps.userId, userId))
    .orderBy(desc(mindmaps.updatedAt), desc(mindmaps.id))
  return rows.map((r) => summaryOf(toMindmap(r)))
}

export async function getMindmap(db: DB, userId: string, input: { id: string }): Promise<Mindmap> {
  const { id: mapId } = mindmapIdInput.parse(input)
  const [row] = await db.select().from(mindmaps).where(mine(userId, mapId)).limit(1)
  if (!row) throw new Error(`No mindmap with id ${mapId}. Find it with list_mindmaps.`)
  return toMindmap(row)
}

// The app names the id itself, so a map made offline opens at once. Made twice
// (a retry), the second does nothing and returns the first.
export async function createMindmap(
  db: DB,
  userId: string,
  input: MindmapCreateInput,
  now = Date.now(),
): Promise<Mindmap> {
  const parsed = mindmapCreateInput.parse(input)
  const mapId = parsed.id ?? newMindmapId()
  const tree = checkNodes(parsed.outline ? fromOutline(parsed.outline) : [])
  const at = new Date(now)
  const [row] = await db
    .insert(mindmaps)
    .values({ id: mapId, userId, title: tidyText(parsed.title ?? ''), nodes: JSON.stringify(tree), createdAt: at, updatedAt: at })
    .onConflictDoNothing()
    .returning()
  if (row) return toMindmap(row)
  return getMindmap(db, userId, { id: mapId })
}

// The app's save: the whole map. One that comes in for a map deleted on
// another device brings it back rather than lose what was there.
export async function saveMindmap(db: DB, userId: string, input: MindmapSaveInput, now = Date.now()): Promise<Mindmap> {
  const parsed = mindmapSaveInput.parse(input)
  const tree = JSON.stringify(checkNodes(parsed.nodes))
  const name = tidyText(parsed.title)
  const at = new Date(now)
  const [row] = await db
    .insert(mindmaps)
    .values({ id: parsed.id, userId, title: name, nodes: tree, createdAt: at, updatedAt: at })
    .onConflictDoUpdate({
      target: mindmaps.id,
      set: { title: name, nodes: tree, updatedAt: at },
      setWhere: eq(mindmaps.userId, userId),
    })
    .returning()
  if (!row) throw new Error(`No mindmap with id ${parsed.id}.`)
  return toMindmap(row)
}

export async function deleteMindmap(db: DB, userId: string, input: { id: string }): Promise<{ deleted: boolean }> {
  const { id: mapId } = mindmapIdInput.parse(input)
  const rows = await db.delete(mindmaps).where(mine(userId, mapId)).returning({ id: mindmaps.id })
  return { deleted: rows.length > 0 }
}

// For MCP and the assistant: change parts of a map by idea id, or replace all
// its ideas with an outline. The changes go in this order: edit, add, move,
// remove. `parentId` "root" means the centre.
export const mindmapUpdateInput = z
  .strictObject({
    id,
    title: title.optional().describe('A new title for the centre idea. "" leaves it untitled.'),
    edit: z
      .array(z.strictObject({ id: nodeId.describe('The idea\'s id, from get_mindmap.'), text: text.min(1).describe('Its new text.') }))
      .min(1)
      .max(MINDMAP_NODES_MAX)
      .optional()
      .describe('New text for ideas already on the map.'),
    add: z
      .array(
        z
          .strictObject({
            parentId: nodeId
              .optional()
              .describe('The idea it branches off, from get_mindmap. "root" or left out: the centre.'),
            text: text.min(1).optional().describe('One idea.'),
            outline: outline.optional().describe('Several ideas at once, nested, instead of `text`.'),
            index: z.number().int().min(0).optional().describe('Its place among the parent\'s ideas, from 0. Left out: last.'),
          })
          .refine((v) => (v.text === undefined) !== (v.outline === undefined), {
            message: 'Pass one of `text` or `outline`.',
          }),
      )
      .min(1)
      .max(MINDMAP_NODES_MAX)
      .optional()
      .describe('New ideas.'),
    move: z
      .array(
        z.strictObject({
          id: nodeId,
          parentId: nodeId.describe('Where it goes: an idea\'s id, or "root" for the centre.'),
          index: z.number().int().min(0).optional(),
        }),
      )
      .min(1)
      .max(MINDMAP_NODES_MAX)
      .optional()
      .describe('Ideas to move, each with everything under it.'),
    remove: z
      .array(nodeId)
      .min(1)
      .max(MINDMAP_NODES_MAX)
      .optional()
      .describe('Ideas to take off, each with everything under it.'),
    outline: outline
      .optional()
      .describe('Every idea on the map, replacing what is there. Pass it alone (with `title` at most). "" empties the map.'),
  })
  .refine((v) => v.outline === undefined || [v.edit, v.add, v.move, v.remove].every((x) => x === undefined), {
    message: 'Pass `outline` alone, or `edit`, `add`, `move` and `remove`.',
  })
  .refine((v) => [v.title, v.edit, v.add, v.move, v.remove, v.outline].some((x) => x !== undefined), {
    message: 'Pass `title`, `outline`, or one of `edit`, `add`, `move` or `remove`.',
  })
export type MindmapUpdateInput = z.infer<typeof mindmapUpdateInput>

const missing = (nodeIdValue: string) =>
  new Error(`No idea with id ${nodeIdValue} on this map. Read it again with get_mindmap.`)

/** The tree with an update's changes made, in order. Throws on an id that isn't there. */
export function applyMindmapChanges(tree: MindNode[], input: Omit<MindmapUpdateInput, 'id' | 'title'>): MindNode[] {
  if (input.outline !== undefined) return fromOutline(input.outline)
  let out = tree
  for (const e of input.edit ?? []) {
    if (!findNode(out, e.id)) throw missing(e.id)
    out = updateNode(out, e.id, (n) => ({ ...n, text: e.text }))
  }
  for (const a of input.add ?? []) {
    const parent = a.parentId ?? ROOT_ID
    if (parent !== ROOT_ID && !findNode(out, parent)) throw missing(parent)
    const made = a.outline !== undefined ? fromOutline(a.outline) : fromOutline(`- ${a.text}`)
    made.forEach((n, i) => {
      out = insertNode(out, parent, n, a.index === undefined ? undefined : a.index + i)
    })
  }
  for (const m of input.move ?? []) {
    if (!findNode(out, m.id)) throw missing(m.id)
    out = moveNode(out, m.id, m.parentId, m.index)
  }
  for (const r of input.remove ?? []) {
    if (!findNode(out, r)) throw missing(r)
    out = removeNode(out, r)
  }
  return out
}

export async function updateMindmap(
  db: DB,
  userId: string,
  input: MindmapUpdateInput,
  now = Date.now(),
): Promise<Mindmap> {
  const { id: mapId, title: nextTitle, ...changes } = mindmapUpdateInput.parse(input)
  const [row] = await db.select().from(mindmaps).where(mine(userId, mapId)).limit(1)
  if (!row) throw new Error(`No mindmap with id ${mapId}. Find it with list_mindmaps.`)
  const tree = JSON.stringify(checkNodes(applyMindmapChanges(readNodes(row.nodes), changes)))

  // Written only over the copy it was worked out from: a save from the app in
  // between (the user still editing) isn't lost, the change is turned down instead.
  const [written] = await db
    .update(mindmaps)
    .set({ nodes: tree, title: nextTitle === undefined ? row.title : tidyText(nextTitle), updatedAt: new Date(now) })
    .where(and(mine(userId, mapId), eq(mindmaps.nodes, row.nodes), eq(mindmaps.title, row.title)))
    .returning()
  if (!written) throw new Error('The mindmap changed while this was being worked out. Read it again with get_mindmap.')
  return toMindmap(written)
}
