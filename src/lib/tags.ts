// Tags, the part shared by the server (the tags and tasks services) and the
// client (the editor's picker, search, the tag pages). A tag is a row with a
// name, a color and a scope: universal (projectId null), or one project, which
// offers it in its sub-projects too, at any depth. The scope only decides where
// a tag is offered and listed. Any task can carry any tag, and moving a task
// never takes one off.
import { PROJECT_COLOR_KEYS } from './constants'
import { ancestorsOf } from './project-tree'
import type { ProjectNode, ProjectTree } from './project-tree'

/** The longest a tag's name can be. */
export const TAG_NAME_MAX = 30

/** What resolving and listing need of a tag. */
export interface TagLike {
  id: string
  projectId: string | null
  name: string
}

/** A typed name as it's stored: trimmed, with one leading "#" dropped. Empty when nothing's left. */
export function normTagName(raw: string): string {
  return raw.trim().replace(/^#/, '').trim()
}

/**
 * What makes two names the same tag: the name with its ASCII letters in lower
 * case. Only ASCII, because that's all SQLite's lower() folds, and the unique
 * indexes on `tags` are built on lower(name), so the two have to agree. Pass a
 * name that's already been through normTagName.
 */
export function tagKey(name: string): string {
  return name.replace(/[A-Z]/g, (c) => c.toLowerCase())
}

/**
 * The scopes a task in `projectId` takes its tags from, nearest first: the
 * project, the projects above it, then universal (null). A project the tree
 * doesn't hold (archived, or gone) has only the universal scope, which is what
 * the app can offer there.
 */
export function scopeChain<P extends ProjectNode>(tree: ProjectTree<P>, projectId: string | null): (string | null)[] {
  if (!projectId || !tree.byId.has(projectId)) return [null]
  const above = ancestorsOf(tree, projectId).map((p) => p.id)
  return [projectId, ...above.reverse(), null]
}

/**
 * The tags offered on a task in `projectId`: its project's, those of the
 * projects above it, and the universal ones. Nearest scope first, then by name.
 */
export function availableTags<T extends TagLike, P extends ProjectNode>(
  tags: T[],
  tree: ProjectTree<P>,
  projectId: string | null,
): T[] {
  const rank = new Map(scopeChain(tree, projectId).map((scope, i) => [scope, i] as const))
  return tags
    .filter((t) => rank.has(t.projectId))
    .sort((a, b) => rank.get(a.projectId)! - rank.get(b.projectId)! || a.name.localeCompare(b.name))
}

export interface ResolvedTagName {
  /** The name as it'll show: the existing tag's spelling, or the typed one. */
  name: string
  key: string
  /** The tag it names, or null for a new universal tag to make. */
  id: string | null
}

/**
 * Names to tags, for a write that gives names rather than ids (MCP, quick
 * add). Each name goes to the first of: a tag the row already carries, in any
 * scope; the nearest scope that has one by that name (the task's project, the
 * projects above it, universal); a new universal tag. Names are normalized and
 * deduped, and blank ones are dropped. `tags` is every tag the user has and
 * `tree` the projects the app shows, so the server and the client pick the same.
 */
export function resolveTagNames<T extends TagLike, P extends ProjectNode>(
  names: string[],
  opts: { tags: T[]; tree: ProjectTree<P>; projectId: string | null; current?: string[] },
): ResolvedTagName[] {
  const byId = new Map(opts.tags.map((t) => [t.id, t] as const))
  const carried = (opts.current ?? []).flatMap((id) => byId.get(id) ?? [])
  const chain = scopeChain(opts.tree, opts.projectId)
  const out: ResolvedTagName[] = []
  const seen = new Set<string>()
  for (const raw of names) {
    const name = normTagName(raw)
    const key = tagKey(name)
    if (!name || seen.has(key)) continue
    seen.add(key)
    let hit = carried.find((t) => tagKey(t.name) === key)
    for (const scope of chain) {
      if (hit) break
      hit = opts.tags.find((t) => t.projectId === scope && tagKey(t.name) === key)
    }
    out.push({ name: hit?.name ?? name, key, id: hit?.id ?? null })
  }
  return out
}

// Every hue but slate, which is what the tags that predate colors wear.
const HUES = PROJECT_COLOR_KEYS.filter((k) => k !== 'slate')

/** A new tag's color: one of the palette's hues, picked by its name, so a name always gets the same one. */
export function defaultTagColor(name: string): string {
  const key = tagKey(normTagName(name))
  // FNV-1a: cheap, and spreads short names across the hues.
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return HUES[(hash >>> 0) % HUES.length]
}
