// MCP output names tags. Tasks and rules carry tag ids, and every object with a
// `tagIds` array also gets `tags`, the same tags by name, right after it: what
// an assistant wants to read, and what these tools returned before tags had ids.
import { and, eq } from 'drizzle-orm'
import { tags } from '@/db/schema'
import { inIds } from '../services/tasks'
import type { ToolCtx } from './tools'

// Tool results are plain JSON-shaped objects; anything else passes through.
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype

function collectTagIds(value: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(value)) {
    for (const v of value) collectTagIds(v, out)
  } else if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'tagIds' && Array.isArray(v)) {
        for (const id of v) if (typeof id === 'string') out.add(id)
      } else {
        collectTagIds(v, out)
      }
    }
  }
  return out
}

/**
 * `value` with a `tags` list of names after every `tagIds`. An id with no tag
 * behind it is left unnamed.
 */
export function withTagNames(value: unknown, names: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((v) => withTagNames(v, names))
  if (!isPlainObject(value)) return value
  const ids = Array.isArray(value.tagIds) ? value.tagIds : null
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (ids && k === 'tags') continue
    out[k] = withTagNames(v, names)
    if (ids && k === 'tagIds') {
      out.tags = ids.flatMap((id) => (typeof id === 'string' && names.has(id) ? [names.get(id)!] : []))
    }
  }
  return out
}

/** A tool's result with its tags named, in one read for all of them. */
export async function nameTags({ db, userId }: ToolCtx, result: unknown): Promise<unknown> {
  const ids = collectTagIds(result, new Set())
  if (!ids.size) return result
  const rows = await db
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(and(eq(tags.userId, userId), inIds(tags.id, [...ids])))
  return withTagNames(result, new Map(rows.map((r) => [r.id, r.name] as const)))
}
