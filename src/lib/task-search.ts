// Searching the task list the app already holds in memory: results appear as
// you type, with no server round trip. Title matches come first, then tags,
// notes and the project name. A query that starts with # looks at tags only:
// "#inp" is every task tagged with a name that has "inp" in it.
import { normTagName } from './tags'
import type { Project, Tag, Task } from './types'

/** The most results a search lists. */
export const SEARCH_LIMIT = 40

// What a # query looks for in tag names: what's after the #, in lower case.
// Null for a query that isn't about tags.
function tagQuery(query: string): string | null {
  const q = query.trim()
  return q.startsWith('#') ? normTagName(q).toLowerCase() : null
}

/** The tags a "#…" query names, by name. Empty for any other query. */
export function searchTags(tags: Tag[], query: string): Tag[] {
  const q = tagQuery(query)
  if (q === null) return []
  return tags.filter((t) => t.name.toLowerCase().includes(q))
}

export function searchTasks(
  tasks: Task[],
  projects: Project[],
  query: string,
  tags: ReadonlyMap<string, Tag>,
): Task[] {
  const byTag = tagQuery(query)
  const q = query.trim().toLowerCase()
  if (!q || byTag === '') return []
  const projectName = new Map(projects.map((p) => [p.id, p.name.toLowerCase()]))
  const tagged = (t: Task, needle: string) =>
    t.tagIds.some((id) => tags.get(id)?.name.toLowerCase().includes(needle))
  const scored: Array<{ task: Task; score: number }> = []
  for (const t of tasks) {
    const title = t.title.toLowerCase()
    let score = 0
    if (byTag !== null) score = tagged(t, byTag) ? 2 : 0
    else if (title.startsWith(q)) score = 4
    else if (title.includes(q)) score = 3
    else if (tagged(t, q)) score = 2
    else if (t.notes.toLowerCase().includes(q)) score = 1
    else if (t.projectId && projectName.get(t.projectId)?.includes(q)) score = 1
    if (!score) continue
    // A closed task is still findable, just never above an open one.
    scored.push({ task: t, score: t.completed ? score - 2.5 : score })
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, SEARCH_LIMIT)
    .map((s) => s.task)
}
