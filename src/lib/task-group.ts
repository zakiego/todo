// Turning a flat task list into the sections a screen renders: one level
// (`mode`), plus an optional second level inside each section (`subMode`), so a
// view can read "Project, then due date". Pure, the View menu picks the modes,
// TaskList only draws what comes back.
import {
  addDays,
  BUCKET_LABEL,
  BUCKET_ORDER,
  bucketFor,
  type DueBucket,
  diffDays,
  formatDayShort,
  formatWeekRange,
  relativeDayLabel,
  relativeWeekLabel,
  startOfWeek,
} from './date'
import { PRIORITY_META, projectColor } from './constants'
import { ancestorsOf, type ProjectTree } from './project-tree'
import type { Priority, Project, Tag, Task } from './types'

export type GroupMode = 'bucket' | 'date' | 'project' | 'priority' | 'tag' | 'none'
/** The second level inside each group. 'none' leaves the group a flat list. */
export type SubGroupMode = Exclude<GroupMode, 'bucket'>

export interface TaskGroup {
  key: string
  label?: string
  /** The header's dot: a project's, tag's or priority's own color. A date group has none. */
  tone?: string
  /** A past date: the header's label turns red. */
  alert?: boolean
  meta?: string
  /** The tag a tag section gathers, so its rows can leave that chip off. */
  tagId?: string
  tasks: Task[]
  /** Second-level sections, when the view asks for one. */
  subgroups?: TaskGroup[]
}

export interface GroupContext {
  today: string
  tree: ProjectTree<Project>
  /** id → tag, for grouping by tag. */
  tags: ReadonlyMap<string, Tag>
  /** On a project's page: its id, so sub-project headers drop the shared path. */
  currentProjectId?: string
}

const PRIORITY_ORDER: Priority[] = ['high', 'medium', 'low', 'none']

const PRIORITY_GROUP_LABEL: Record<Priority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
}

// The day or days a bucket covers, beside its header.
function bucketMeta(b: DueBucket, today: string): string | undefined {
  if (b === 'today') return formatDayShort(today, today)
  if (b === 'week') return formatWeekRange(startOfWeek(today), today)
  if (b === 'nextWeek') return formatWeekRange(addDays(startOfWeek(today), 7), today)
  return undefined
}

/** Split a list on one axis. Empty groups are never emitted. */
function splitOn(tasks: Task[], mode: GroupMode, ctx: GroupContext): TaskGroup[] {
  const { today, tree, tags, currentProjectId } = ctx
  if (mode === 'none') return [{ key: 'all', tasks }]

  if (mode === 'date') {
    const byDate = new Map<string, Task[]>()
    const byWeek = new Map<string, Task[]>()
    const noDate: Task[] = []
    for (const t of tasks) {
      if (t.dueDate) (byDate.get(t.dueDate) ?? byDate.set(t.dueDate, []).get(t.dueDate)!).push(t)
      else if (t.dueWeek) (byWeek.get(t.dueWeek) ?? byWeek.set(t.dueWeek, []).get(t.dueWeek)!).push(t)
      else noDate.push(t)
    }
    // Each group with the key it sorts on. A planned week heads the days it
    // covers: it sorts on its Monday, just ahead of that Monday's own group.
    const dated: [string, TaskGroup][] = [
      ...[...byDate].map(([d, list]): [string, TaskGroup] => {
        const label = relativeDayLabel(d, today)
        const short = formatDayShort(d, today)
        // A day far enough off has no name, so its label is already the date.
        return [`${d}:1`, { key: d, label, alert: diffDays(today, d) < 0, meta: label === short ? undefined : short, tasks: list }]
      }),
      ...[...byWeek].map(([w, list]): [string, TaskGroup] => [
        `${w}:0`,
        {
          key: `week:${w}`,
          label: relativeWeekLabel(w, today),
          alert: bucketFor({ dueDate: null, dueWeek: w }, today) === 'overdue',
          meta: formatWeekRange(w, today),
          tasks: list,
        },
      ]),
    ]
    const out = dated.sort(([a], [b]) => (a < b ? -1 : 1)).map(([, g]) => g)
    if (noDate.length) out.push({ key: 'none', label: 'Someday', tasks: noDate })
    return out
  }

  if (mode === 'project') {
    // Sidebar order: Inbox first, then projects as the sidebar nests them. Tasks
    // pointing at an unknown project fold into the Inbox rather than vanishing.
    const inbox: Task[] = []
    const byProject = new Map<string, Task[]>()
    for (const t of tasks) {
      const pid = t.projectId && tree.byId.has(t.projectId) ? t.projectId : null
      if (!pid) inbox.push(t)
      else (byProject.get(pid) ?? byProject.set(pid, []).get(pid)!).push(t)
    }
    const out: TaskGroup[] = []
    if (inbox.length) out.push({ key: 'inbox', label: 'Inbox', tasks: inbox })
    for (const { project: p } of tree.rows) {
      const list = byProject.get(p.id)
      if (!list) continue
      // A sub-project's header names the projects above it, starting below the
      // page's own project on a project page.
      const path = p.id === currentProjectId ? [] : ancestorsOf(tree, p.id)
      const from = path.findIndex((a) => a.id === currentProjectId) + 1
      const meta = path.slice(from).map((a) => a.name).join(' › ') || undefined
      out.push({ key: p.id, label: p.name, tone: projectColor(p.color).dot, meta, tasks: list })
    }
    return out
  }

  if (mode === 'priority') {
    const byPriority = new Map<Priority, Task[]>()
    for (const t of tasks) {
      ;(byPriority.get(t.priority) ?? byPriority.set(t.priority, []).get(t.priority)!).push(t)
    }
    return PRIORITY_ORDER.filter((p) => byPriority.has(p)).map((p) => ({
      key: p,
      label: PRIORITY_GROUP_LABEL[p],
      tone: PRIORITY_META[p].token ?? undefined,
      tasks: byPriority.get(p)!,
    }))
  }

  if (mode === 'tag') {
    // A task with several tags shows up under each of them. An id with no tag
    // behind it (deleted a moment ago) doesn't count, so a task left with
    // nothing else lands under No tag.
    const byTag = new Map<string, Task[]>()
    const untagged: Task[] = []
    for (const t of tasks) {
      const ids = [...new Set(t.tagIds)].filter((id) => tags.has(id))
      if (!ids.length) untagged.push(t)
      for (const id of ids) (byTag.get(id) ?? byTag.set(id, []).get(id)!).push(t)
    }
    // The Tags page's order: the universal tags, then each project's in sidebar
    // order, then those of a project the sidebar doesn't show (an archived one).
    // By name within each.
    const projectRank = new Map(tree.rows.map((r, i) => [r.project.id, i + 1] as const))
    const rank = (g: Tag) => (g.projectId === null ? 0 : (projectRank.get(g.projectId) ?? projectRank.size + 1))
    const used = [...byTag.keys()].map((id) => tags.get(id)!)
    used.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    const out: TaskGroup[] = used.map((g) => ({
      key: g.id,
      label: `#${g.name}`,
      tone: projectColor(g.color).dot,
      // A project's tag names its project, except on that project's own page.
      meta: g.projectId && g.projectId !== currentProjectId ? tree.byId.get(g.projectId)?.name : undefined,
      tagId: g.id,
      tasks: byTag.get(g.id)!,
    }))
    if (untagged.length) out.push({ key: 'untagged', label: 'No tag', tasks: untagged })
    return out
  }

  // bucket
  const buckets = new Map<DueBucket, Task[]>()
  for (const t of tasks) {
    const b = bucketFor(t, today)
    ;(buckets.get(b) ?? buckets.set(b, []).get(b)!).push(t)
  }
  return BUCKET_ORDER.filter((b) => buckets.has(b)).map((b) => ({
    key: b,
    label: BUCKET_LABEL[b],
    alert: b === 'overdue',
    meta: bucketMeta(b, today),
    tasks: buckets.get(b)!,
  }))
}

/**
 * A second level only means something when it splits on a different axis than
 * the first, and when there is a first level to split.
 */
export function isSubGrouped(mode: GroupMode, subMode: SubGroupMode): boolean {
  return subMode !== 'none' && mode !== 'none' && subMode !== mode
}

/** The collapsed-state bucket for a view: one set per grouping combination. */
export function groupStorageMode(mode: GroupMode, subMode: SubGroupMode): string {
  return isSubGrouped(mode, subMode) ? `${mode}>${subMode}` : mode
}

/** A sub-section's collapse key, namespaced by the group it sits in. */
export function subGroupKey(parentKey: string, key: string): string {
  return `${parentKey}/${key}`
}

export function groupTasks(
  tasks: Task[],
  mode: GroupMode,
  subMode: SubGroupMode,
  ctx: GroupContext,
): TaskGroup[] {
  const groups = splitOn(tasks, mode, ctx)
  if (!isSubGrouped(mode, subMode)) return groups
  return groups.map((g) => ({ ...g, subgroups: splitOn(g.tasks, subMode, ctx) }))
}
