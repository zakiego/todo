// Data layer. Tasks, projects, tags and focus sessions live in TanStack DB
// collections (src/lib/collections.ts): reactive reads via useLiveQuery,
// optimistic writes via the collection's insert/update/delete (which sync to
// the server through the collection's on* handlers). The checklist, links and
// task detail stay on plain TanStack Query. The mutation hooks keep a
// useMutation-shaped API (.mutate / .mutateAsync / .isPending) so call sites
// are unchanged; each mutationFn just drives the collection and awaits the
// server round-trip.
// Every write is that one round trip: its response goes straight into the
// caches, and nothing refetches afterwards.
import { useMemo, useSyncExternalStore } from 'react'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MutationOptions, QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { createLiveQueryCollection, createOptimisticAction, eq, inArray, useLiveQuery } from '@tanstack/react-db'
import * as taskFns from '@/server/tasks'
import * as recurringFns from '@/server/recurring'
import * as notebookFns from '@/server/notebook'
import * as mindmapFns from '@/server/mindmap'
import * as scratchpadFns from '@/server/scratchpad'
import * as googleFns from '@/server/google-calendar'
import * as mcpServerFns from '@/server/mcp-servers'
import * as tokenFns from '@/server/tokens'
import type { PersonalTokenRow, TokenInput } from '@/server/services/tokens'
import { getSession } from '@/server/auth-fns'
import type { SessionUser } from '@/server/auth-fns'
import {
  afterRows,
  focusCollection,
  patchTask,
  projectCollection,
  removeTasks,
  sendFocusStart,
  sendRelated,
  sendWhenOnline,
  tagCollection,
  taskCollection,
  unlinkRule,
  upsertTasks,
} from '@/lib/collections'
import type { FocusMutationMeta } from '@/lib/collections'
import { addScratchpadNotes, applyCommand, isLive, pickFocusTasks } from '@/lib/focus'
import type { FocusCommand } from '@/lib/focus'
import { getFoldingDeletes, getPendingDeletes, subscribePendingDeletes } from '@/lib/pending-deletes'
import { getPendingRuleDeletes, subscribePendingRuleDeletes } from '@/lib/pending-rule-deletes'
import { setFocusPrefs } from '@/lib/focus-prefs'
import {
  dropNotebookPad,
  getHiddenNotebooks,
  inNotebookOrder,
  notebookPad,
  subscribeHiddenNotebooks,
} from '@/lib/notebook'
import { notebookPreview } from '@/lib/notebook-format'
import { dropMindmapPad, getHiddenMindmaps, inMindmapOrder, markNewMindmap, mindmapPad, subscribeHiddenMindmaps } from '@/lib/mindmap'
import { countNodes, mindmapPreview, parseDoc, serializeDoc } from '@/lib/mindmap-tree'
import { handOffPads, scratchpad, todoPad, type PadsHandOff } from '@/lib/scratchpad'
import { compareTasks } from '@/lib/task-sort'
import { deriveRelations } from '@/lib/task-relations'
import { buildTaskTree } from '@/lib/task-tree'
import type { TaskTree } from '@/lib/task-tree'
import { buildProjectTree, rollUpCounts, withoutArchived } from '@/lib/project-tree'
import type { ProjectTree } from '@/lib/project-tree'
import { newId } from '@/lib/id'
import { isClosedStatus } from '@/lib/constants'
import { startOfWeek } from '@/lib/date'
import { defaultTagColor, normTagName } from '@/lib/tags'
import { fetchRange, forgetCachedEvents, readCachedEvents, writeCachedEvents } from '@/lib/google-calendar'
import { markArriving } from '@/lib/arriving-rows'
import type { TaskDetail, TaskInput, TaskUpdateInput } from '@/server/services/tasks'
import type { ProjectInput, ProjectUpdateInput } from '@/server/services/projects'
import type { TagInput, TagUpdateInput } from '@/server/services/tags'
import type { FocusStartInput } from '@/server/services/focus'
import type { Notebook, NotebookSummary } from '@/server/services/notebook'
import type { Mindmap, MindmapSummary } from '@/server/services/mindmap'
import type { McpServer, McpServerInput } from '@/server/services/mcp-servers'
import type { FocusSession, Project, Tag, Task, TaskStatus } from '@/lib/types'

export const qk = {
  session: ['session'] as const,
  task: (id: string) => ['task', id] as const,
  googleStatus: ['google-calendar', 'status'] as const,
  googleEvents: (day: string) => ['google-calendar', 'events', day] as const,
  mcpServers: ['mcp-servers'] as const,
  tokens: ['personal-tokens'] as const,
}

// ---- Session ----

// The signed-in user (or null), read by the root route's beforeLoad on every
// navigation. Cached so a tab switch never waits on a server round trip: SSR
// fetches it once and dehydrates it to the client, and a stale entry refetches
// in the background. gcTime is Infinity because ensureQueryData creates no
// observer, so the default 5 min GC would drop it and the next navigation would
// block on a fetch again. Sign-in/out must update it (login.tsx, useSignOut).
export const sessionQuery = queryOptions({
  queryKey: qk.session,
  queryFn: () => getSession(),
  staleTime: 5 * 60_000,
  gcTime: Infinity,
})

// The signed-in user, straight from that cache. It's there on the first render,
// server included, so account UI never flashes a placeholder name.
export function useSessionUser(): SessionUser | null {
  return useQuery(sessionQuery).data ?? null
}

// ---- Reads (TanStack DB live queries) ----

// Ids deleted behind an Undo toast (src/lib/pending-deletes.ts). They're gone
// from every screen until the toast closes and the delete goes out.
function usePendingDeletes(): ReadonlySet<string> {
  return useSyncExternalStore(subscribePendingDeletes, getPendingDeletes, getPendingDeletes)
}

// Deleted rows still folding out of the lists (src/lib/pending-deletes.ts).
export function useFoldingDeletes(): ReadonlySet<string> {
  return useSyncExternalStore(subscribePendingDeletes, getFoldingDeletes, getFoldingDeletes)
}

// One live query per list, made the first time anything asks and kept for good
// (gcTime 0): a screen and an editor reading the tasks read the same one, rather
// than each building its own as it mounts. Not at module scope, where the Worker
// loads this file too.
function shared<T>(make: () => T): () => T {
  let made: T | undefined
  return () => (made ??= make())
}

const liveTasks = shared(() =>
  createLiveQueryCollection({
    id: 'live:tasks',
    query: (q) => q.from({ t: taskCollection }),
    startSync: true,
    gcTime: 0,
  }),
)
const liveOpenTasks = shared(() =>
  createLiveQueryCollection({
    id: 'live:open-tasks',
    query: (q) => q.from({ t: taskCollection }).where(({ t }) => eq(t.completed, false)),
    startSync: true,
    gcTime: 0,
  }),
)
const liveProjects = shared(() =>
  createLiveQueryCollection({
    id: 'live:projects',
    query: (q) => q.from({ p: projectCollection }).orderBy(({ p }) => p.position, 'asc'),
    startSync: true,
    gcTime: 0,
  }),
)
const liveTags = shared(() =>
  createLiveQueryCollection({
    id: 'live:tags',
    query: (q) => q.from({ g: tagCollection }),
    startSync: true,
    gcTime: 0,
  }),
)

// The derived, sorted task list, worked out once per change however many
// components read it. It holds still between changes, and so do the rows in it,
// which is what lets a list's rows skip a render.
let derivedTasks: { data: Task[]; hidden: ReadonlySet<string>; tasks: Task[] } | null = null

function deriveTasks(data: Task[], hidden: ReadonlySet<string>): Task[] {
  const last = derivedTasks
  if (last && last.hidden === hidden && last.data.length === data.length && last.data.every((t, i) => t === data[i])) {
    return last.tasks
  }
  // Live queries don't preserve the server's multi-key sort, so re-apply it here
  // (the one canonical order, shared with the server).
  const tasks = deriveRelations(hidden.size ? data.filter((t) => !hidden.has(t.id)) : data).sort(compareTasks)
  derivedTasks = { data, hidden, tasks }
  return tasks
}

// Every open/completed task, in canonical agenda order. Screens filter this
// single collection client-side (by project, completion, due date) instead of
// hitting the server per view. Cross-row fields (sub-task counts, blockers, a
// sub-task's project) are derived here from the whole list, so a write never
// has to refetch to keep them right. A pending delete is dropped before that,
// so its sub-tasks already read as top-level, as the server will make them.
export function useTasks(): { tasks: Task[]; isLoading: boolean } {
  const { data, isLoading } = useLiveQuery(liveTasks())
  const hidden = usePendingDeletes()
  const tasks = useMemo(() => deriveTasks(data, hidden), [data, hidden])
  return { tasks, isLoading }
}

// The projects the app lists, in sidebar order. Archived ones, and everything
// under one, are left out (useArchivedProjects has them).
export function useProjects(): Project[] {
  const { data } = useLiveQuery(liveProjects())
  return useMemo(() => withoutArchived(data), [data])
}

// Every project, archived or not, for the Archived screen, which shows each
// archived one with what's under it.
export function useAllProjects(): Project[] {
  return useLiveQuery(liveProjects()).data
}

// How many projects are archived, for the links to the Archived screen.
export function useArchivedCount(): number {
  const { data } = useLiveQuery(liveProjects())
  return useMemo(() => data.filter((p) => p.archived).length, [data])
}

// The projects as a tree (sub-projects under their parent, any depth), in
// sidebar order.
export function useProjectTree(): ProjectTree<Project> {
  const projects = useProjects()
  return useMemo(() => buildProjectTree(projects), [projects])
}

// Open tasks per project id, for the sidebar badges. Counted from the live task
// list rather than the server's `activeCount`, so a badge always matches the
// project page and drops the moment a task is ticked off. Like that page, a
// project's count includes its sub-projects' tasks, and an in-progress task
// still counts (it's `completed` that answers "is it closed?", not the status).
export function useOpenTaskCounts(): Map<string, number> {
  const tree = useProjectTree()
  const { data } = useLiveQuery(liveOpenTasks())
  const hidden = usePendingDeletes()
  return useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of data) {
      if (t.projectId && !hidden.has(t.id)) counts.set(t.projectId, (counts.get(t.projectId) ?? 0) + 1)
    }
    return rollUpCounts(tree, counts)
  }, [data, tree, hidden])
}

// Every tag, in every scope, by name. The editor's picker narrows them to what
// a task's project offers (availableTags).
export function useTags(): Tag[] {
  const { data } = useLiveQuery(liveTags())
  return useMemo(() => [...data].sort((a, b) => a.name.localeCompare(b.name)), [data])
}

// id → tag, for turning a task's tagIds into chips.
export function useTagMap(): Map<string, Tag> {
  const tags = useTags()
  return useMemo(() => new Map(tags.map((t) => [t.id, t] as const)), [tags])
}

// Open tasks per tag id, for the tag list and a tag's page. Counted from the
// live task list like the project badges, so a count drops the moment a task
// is ticked off.
export function useTagCounts(): Map<string, number> {
  const { data } = useLiveQuery(liveOpenTasks())
  const hidden = usePendingDeletes()
  return useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of data) {
      if (hidden.has(t.id)) continue
      for (const id of t.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    return counts
  }, [data, hidden])
}

// The task list as a tree (top-level tasks, each with its sub-tasks at any
// depth). Screens that nest sub-tasks under their parent use this; date-driven
// screens still filter the flat `useTasks()` list (a dated sub-task belongs in
// Today).
export function useTaskTree(): { tree: TaskTree; isLoading: boolean } {
  const { tasks, isLoading } = useTasks()
  const tree = useMemo(() => buildTaskTree(tasks), [tasks])
  return { tree, isLoading }
}

// Whether a task still repeats: a rule made it, and that rule isn't being
// stopped behind an Undo toast (src/lib/pending-rule-deletes.ts). No task (the
// editor on a new one) reads as not repeating.
export function useIsRepeating(task: Task | null | undefined): boolean {
  const stopping = useSyncExternalStore(subscribePendingRuleDeletes, getPendingRuleDeletes, getPendingRuleDeletes)
  return !!task?.recurringId && !stopping.has(task.recurringId)
}

// ---- Task detail (subtasks), plain TanStack Query ----

// Reloads every time the editor opens (the cached copy shows meanwhile). The
// checklist and link writes recount the row from this cache, so a copy left
// over from before an MCP edit must not linger.
export function taskDetailQuery(id: string) {
  return queryOptions({
    queryKey: qk.task(id),
    queryFn: () => taskFns.fetchTaskDetail({ data: { id } }),
    staleTime: 0,
  })
}

// ---- Google Calendar (plain Query: read-only, nothing to sync back) ----

export const googleStatusQuery = queryOptions({
  queryKey: qk.googleStatus,
  queryFn: () => googleFns.fetchGoogleCalendarStatus(),
  staleTime: 60_000,
})

// The day's events. The last answer is kept on the device and used as the
// first paint (stale, so it refetches at once), and an event moved in Google
// Calendar shows up when the app comes back to the front.
export function googleEventsQuery(day: string, userId: string) {
  return queryOptions({
    queryKey: qk.googleEvents(day),
    queryFn: async () => {
      const result = await googleFns.fetchGoogleEvents({ data: fetchRange(day) })
      // Only events are worth painting early; a stale "lost access" isn't.
      if (result.status === 'ok') writeCachedEvents(day, userId, result)
      else forgetCachedEvents()
      return result
    },
    initialData: () => (typeof window === 'undefined' ? undefined : readCachedEvents(day, userId)),
    initialDataUpdatedAt: 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  })
}

export function useDisconnectGoogle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => googleFns.disconnectGoogleCalendar(),
    meta: { inlineError: true },
    onSuccess: () => {
      queryClient.setQueryData(qk.googleStatus, (s) =>
        s ? { ...s, connected: false, needsReconnect: false, email: null } : s,
      )
      forgetCachedEvents()
      queryClient.removeQueries({ queryKey: ['google-calendar', 'events'] })
    },
  })
}

// ---- Other MCP servers the assistant may use (plain Query, Settings only) ----
// Each write puts the server's answer into the list; nothing refetches.

export const mcpServersQuery = queryOptions({
  queryKey: qk.mcpServers,
  queryFn: () => mcpServerFns.fetchMcpServers(),
  staleTime: 60_000,
})

function putMcpServer(queryClient: QueryClient, server: McpServer) {
  queryClient.setQueryData<McpServer[]>(qk.mcpServers, (list = []) =>
    list.some((s) => s.id === server.id) ? list.map((s) => (s.id === server.id ? server : s)) : [...list, server],
  )
}

export function useAddMcpServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (data: McpServerInput) => mcpServerFns.addMcpServer({ data }),
    meta: { inlineError: true },
    onSuccess: (server) => putMcpServer(queryClient, server),
  })
}

export function useRefreshMcpServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => mcpServerFns.refreshMcpServer({ data: { id } }),
    meta: { inlineError: true },
    onSuccess: (server) => putMcpServer(queryClient, server),
  })
}

// Flips at once; a failure puts it back and raises the usual toast.
export function useSetMcpServerEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => mcpServerFns.setMcpServerEnabled({ data: v }),
    onMutate: ({ id, enabled }) => {
      const before = queryClient.getQueryData<McpServer[]>(qk.mcpServers)
      queryClient.setQueryData<McpServer[]>(qk.mcpServers, (list) =>
        list?.map((s) => (s.id === id ? { ...s, enabled } : s)),
      )
      return { before }
    },
    onError: (_err, _v, ctx) => ctx?.before && queryClient.setQueryData(qk.mcpServers, ctx.before),
    onSuccess: (server) => putMcpServer(queryClient, server),
  })
}

// Hides a server at once and removes it when its Undo toast goes away, long
// after its row unmounted, so this is a plain function rather than a hook.
export function removeMcpServerLater(queryClient: QueryClient, server: McpServer) {
  const before = queryClient.getQueryData<McpServer[]>(qk.mcpServers) ?? []
  const at = Math.max(0, before.findIndex((s) => s.id === server.id))
  const without = (list: McpServer[] = []) => list.filter((s) => s.id !== server.id)
  // Back where it was, in the list as it is now (another one may be going too).
  const restore = () =>
    queryClient.setQueryData<McpServer[]>(qk.mcpServers, (list = []) => {
      const rest = without(list)
      return [...rest.slice(0, at), server, ...rest.slice(at)]
    })
  queryClient.setQueryData<McpServer[]>(qk.mcpServers, without)
  let settled = false
  const send = () => {
    if (settled) return
    settled = true
    mcpServerFns.removeMcpServer({ data: { id: server.id } }).then(
      // Again once it's gone: a refresh that answered meanwhile may have put it back.
      () => queryClient.setQueryData<McpServer[]>(qk.mcpServers, without),
      () => {
        restore()
        toast.error(`Couldn't remove ${server.name}.`)
      },
    )
  }
  toast(`Removed ${server.name}`, {
    action: {
      label: 'Undo',
      onClick: () => {
        settled = true
        restore()
      },
    },
    onDismiss: send,
    onAutoClose: send,
  })
}

// ---- Task mutations (optimistic via the collection) ----
// Each one is a plain options object as well as a hook, so an action can also
// run outside a component: an Undo, or a delete that goes out when its toast
// closes, long after the row that started it unmounted (see runMutation).
//
// A failed write rolls back and raises a "Couldn't save" toast with Retry
// (router.tsx). `inlineError` opts a call site out when it already shows the
// error itself, like the editor that stays open on a failed save.
type MutationOpts = { inlineError?: boolean }
const errorMeta = (opts?: MutationOpts) => (opts?.inlineError ? { inlineError: true } : undefined)

// Run a write through the router's QueryClient without a component, so it still
// counts toward the sync indicator and gets the failure toast.
export function runMutation<TVars>(qc: QueryClient, options: MutationOptions<void, Error, TVars>, variables: TVars) {
  return qc.getMutationCache().build(qc, options).execute(variables)
}

export interface SetStatusVars {
  id: string
  status: TaskStatus
  reason?: string | null
}

// The optimistic twin of the server's `statusPatch`: status plus the mirrors
// that have to move with it, written together so the row never shows a status
// and a `completed` that disagree.
function applyStatus(d: Task, status: TaskStatus, reason?: string | null): void {
  const now = Date.now()
  d.status = status
  d.completed = isClosedStatus(status)
  d.completedAt = status === 'done' ? now : null
  d.cancelledAt = status === 'cancelled' ? now : null
  d.cancelReason = status === 'cancelled' ? (reason ?? null) : null
}

// Move a task through its lifecycle: the checkbox goes done ⇄ open, the row
// menus start and stop it, the editor also cancels. Optimistic: mirror the
// server's status/timestamp bookkeeping so the row settles into its final look
// immediately.
async function persistStatus({ id, status, reason }: SetStatusVars): Promise<void> {
  const tx = taskCollection.update(id, (d) => applyStatus(d, status, reason))
  await tx.isPersisted.promise
}

export const setStatusMutation: MutationOptions<void, Error, SetStatusVars> = {
  mutationFn: persistStatus,
}

export function useSetTaskStatus() {
  return useMutation(setStatusMutation)
}

// The checkbox. Its own mutation rather than a wrapper around setStatus, so a
// failure raises one toast, not two.
export function useToggleTask() {
  return useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      persistStatus({ id, status: completed ? 'done' : 'open' }),
  })
}

// A new task as the server will make it, under the client's own id: the server
// reuses it, so the optimistic row keeps a stable key through confirmation (no
// flicker).
function draftTask(input: TaskInput, id = newId('task')): Task {
  const now = Date.now()
  // Planned for a week: the server stores its Monday, with no day or time.
  const dueWeek = input.dueWeek ? startOfWeek(input.dueWeek) : null
  return {
    id,
    projectId: input.projectId ?? null,
    parentId: input.parentId ?? null,
    title: input.title,
    notes: input.notes ?? '',
    dueDate: dueWeek ? null : (input.dueDate ?? null),
    dueTime: dueWeek ? null : (input.dueTime ?? null),
    dueWeek,
    priority: input.priority ?? 'none',
    status: 'open',
    completed: false,
    completedAt: null,
    cancelledAt: null,
    cancelReason: null,
    position: now,
    createdAt: now,
    updatedAt: now,
    tagIds: input.tagIds ?? [],
    reminders: input.reminders ?? [],
    recurringId: null,
    subtaskTotal: 0,
    subtaskDone: 0,
    childTotal: 0,
    childDone: 0,
    linkCount: 0,
    links: [],
    blockedBy: [],
    blocks: [],
    blocked: false,
    related: [],
  }
}

function draftProject(input: ProjectInput, id = newId('proj')): Project {
  return {
    id,
    parentId: input.parentId ?? null,
    name: input.name,
    color: input.color ?? 'slate',
    icon: input.icon ?? '',
    archived: false,
    // Sorts the new project last optimistically; the server assigns the real
    // max+1, which the write writes back.
    position: Date.now(),
    activeCount: 0,
  }
}

export function useCreateTask(opts?: MutationOpts) {
  return useMutation({
    meta: errorMeta(opts),
    mutationFn: async (input: TaskInput) => {
      const draft = draftTask(input)
      // The new row plays into its list (TaskRow's FoldAway).
      markArriving([draft.id])
      const tx = taskCollection.insert(draft)
      await tx.isPersisted.promise
    },
  })
}

// The optimistic half of an update: the same fields the server will change.
function applyFields(d: Task, fields: Omit<TaskUpdateInput, 'id'>): void {
  if (fields.title !== undefined) d.title = fields.title
  if (fields.notes !== undefined) d.notes = fields.notes
  // A task has a day or a week, never both, as on the server: a date
  // drops the week, and a week drops the date and its time.
  if (fields.dueDate !== undefined) {
    d.dueDate = fields.dueDate
    if (fields.dueDate) d.dueWeek = null
    // Clearing the day takes its time too, unless the same write sets one.
    else if (fields.dueTime === undefined) d.dueTime = null
  }
  if (fields.dueTime !== undefined) d.dueTime = fields.dueTime
  if (fields.dueWeek !== undefined) {
    d.dueWeek = fields.dueWeek && startOfWeek(fields.dueWeek)
    if (d.dueWeek) {
      d.dueDate = null
      d.dueTime = null
    }
  }
  if (fields.priority !== undefined) d.priority = fields.priority
  if (fields.projectId !== undefined) d.projectId = fields.projectId
  if (fields.tagIds !== undefined) d.tagIds = fields.tagIds
  if (fields.reminders !== undefined) d.reminders = fields.reminders
  // `status` is the explicit form and `completed` the shorthand; given both,
  // status wins, as it does on the server. Most status changes come through
  // useSetTaskStatus instead, but a bulk edit routes through here.
  if (fields.status !== undefined) {
    applyStatus(d, fields.status, fields.cancelReason)
  } else if (fields.completed !== undefined) {
    applyStatus(d, fields.completed ? 'done' : 'open')
  }
}

export const updateTaskMutation: MutationOptions<void, Error, TaskUpdateInput> = {
  mutationFn: async (input) => {
    const { id, ...fields } = input
    const tx = taskCollection.update(id, (d) => applyFields(d, fields))
    await tx.isPersisted.promise
  },
}

// Several tasks, one request. The collection's own handlers send one write per
// row, so a bulk edit goes through an optimistic action instead: patch every
// row locally, send the whole list, then write the server's rows back.
const updateManyAction = createOptimisticAction<TaskUpdateInput[]>({
  onMutate: (patches) => {
    for (const { id, ...fields } of patches) {
      taskCollection.update(id, (d) => applyFields(d, fields))
    }
  },
  mutationFn: async (patches) => {
    await afterRows(patches.flatMap((p) => p.tagIds ?? []))
    const { tasks: saved, errors } = await sendWhenOnline(() =>
      taskFns.updateTasks({ data: { tasks: patches } }),
    )
    upsertTasks(saved, new Set(patches.filter((p) => p.projectId !== undefined).map((p) => p.id)))
    // Rows the server refused keep their old values: they're simply not in
    // `saved`, so dropping the optimistic state puts them back.
    if (errors.length) throw new Error(errors[0].error)
  },
})

export const updateTasksMutation: MutationOptions<void, Error, TaskUpdateInput[]> = {
  mutationFn: async (patches) => {
    await updateManyAction(patches).isPersisted.promise
  },
}

export function useUpdateTask(opts?: MutationOpts) {
  return useMutation({ ...updateTaskMutation, meta: errorMeta(opts) })
}

// Replace a task's blocker set. `blocked`, and the blockers' own `blocks`, are
// derived from every row's blockedBy on read, so only this row changes.
export function useSetBlockedBy() {
  return useMutation({
    mutationFn: async ({ id, blockedBy }: { id: string; blockedBy: string[] }) => {
      const tx = taskCollection.update(id, (d) => {
        d.blockedBy = blockedBy
      })
      await tx.isPersisted.promise
    },
  })
}

export interface SetRelatedVars {
  id: string
  relatedId: string
  /** True to relate the two tasks, false to take the link off. */
  related: boolean
}

// Relate two tasks or unrelate them. The link is two-way, so both rows change
// here at once, and one request (sendRelated) sends it and writes both back.
const setRelatedAction = createOptimisticAction<SetRelatedVars>({
  onMutate: ({ id, relatedId, related }) => {
    for (const [a, b] of [
      [id, relatedId],
      [relatedId, id],
    ]) {
      if (!taskCollection.has(a)) continue
      taskCollection.update(a, (d) => {
        if (!related) d.related = d.related.filter((r) => r !== b)
        else if (!d.related.includes(b)) d.related = [...d.related, b]
      })
    }
  },
  mutationFn: ({ id, relatedId, related }) => sendRelated(id, relatedId, related),
})

export function useSetRelated() {
  return useMutation({
    mutationFn: async (vars: SetRelatedVars) => {
      await setRelatedAction(vars).isPersisted.promise
    },
  })
}

// The bulk counterpart, for the selection toolbar: one request, and the rows
// the server confirms are dropped from the collection.
const deleteManyAction = createOptimisticAction<string[]>({
  onMutate: (ids) => {
    for (const id of ids) taskCollection.delete(id)
  },
  mutationFn: async (ids) => {
    const { deleted, errors } = await sendWhenOnline(() => taskFns.deleteTasks({ data: { ids } }))
    removeTasks(deleted.map((d) => d.id))
    if (errors.length) throw new Error(errors[0].error)
  },
})

export const deleteTasksMutation: MutationOptions<void, Error, string[]> = {
  mutationFn: async (ids) => {
    await deleteManyAction(ids).isPersisted.promise
  },
}

export const deleteTaskMutation: MutationOptions<void, Error, { id: string }> = {
  mutationFn: async ({ id }) => {
    const tx = taskCollection.delete(id)
    await tx.isPersisted.promise
  },
}

// Stop a repeat by deleting its rule. The server unlinks the tasks the rule
// already made (they stay, as plain tasks) in the same request, and the rows
// here follow without a refetch.
export const deleteRuleMutation: MutationOptions<void, Error, { id: string }> = {
  mutationFn: async ({ id }) => {
    await sendWhenOnline(() => recurringFns.deleteRecurring({ data: { id } }))
    unlinkRule(id)
  },
}

// Attach a task as a sub-task (child issue), re-parent, or detach it (parentId
// = null). Optimistic via the collection; the server enforces the nesting/cycle
// rules. When attaching, pass the parent's projectId so the child inherits it
// optimistically (the server does the same).
export interface SetParentVars {
  id: string
  parentId: string | null
  projectId?: string | null
}

export const setParentMutation: MutationOptions<void, Error, SetParentVars> = {
  mutationFn: async ({ id, parentId, projectId }) => {
    const tx = taskCollection.update(id, (d) => {
      d.parentId = parentId
      if (projectId !== undefined) d.projectId = projectId
    })
    await tx.isPersisted.promise
  },
}

export function useSetParent() {
  return useMutation(setParentMutation)
}

// ---- Checklist + link mutations (plain TanStack Query). These aren't
// optimistic: each waits for the server, then writes its response into the
// task's detail cache and the counts onto the task row. That happens before the
// mutation settles, so the editor's spinner clears on the new state. ----

// Copy what a task row shows of its detail (checklist progress, link favicons)
// onto the row in the task collection.
function syncRowFromDetail(qc: QueryClient, taskId: string) {
  const d = qc.getQueryData<TaskDetail | null>(qk.task(taskId))
  if (!d) return
  patchTask({
    id: taskId,
    subtaskTotal: d.subtasks.length,
    subtaskDone: d.subtasks.filter((s) => s.completed).length,
    links: d.links.map(({ id, url, title, faviconUrl }) => ({ id, url, title, faviconUrl })),
    linkCount: d.links.length,
  })
}

// Apply a server response to a task's cached detail. While that detail is still
// loading, the fetch in flight may predate this write (and would overwrite a
// patch when it lands), so drop it and load a fresh copy instead.
async function applyToDetail(qc: QueryClient, taskId: string, update: (d: TaskDetail) => TaskDetail) {
  const key = qk.task(taskId)
  if (qc.getQueryData(key) && !qc.isFetching({ queryKey: key })) {
    qc.setQueryData<TaskDetail | null>(key, (d) => (d ? update(d) : d))
  } else {
    await qc.cancelQueries({ queryKey: key })
    await qc.refetchQueries({ queryKey: key })
  }
  syncRowFromDetail(qc, taskId)
}

// A failed write may still have landed; reload the detail to find out.
function resyncDetail(qc: QueryClient, taskId: string) {
  void qc.invalidateQueries({ queryKey: qk.task(taskId) })
}

// The checklist and link inputs say themselves when an add fails.
export function useAddSubtask() {
  const qc = useQueryClient()
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (vars: { taskId: string; title: string }) => taskFns.addSubtask({ data: vars }),
    onSuccess: (sub, vars) =>
      applyToDetail(qc, vars.taskId, (d) => ({
        ...d,
        subtasks: [...d.subtasks.filter((s) => s.id !== sub.id), sub],
      })),
    onError: (_e, vars) => resyncDetail(qc, vars.taskId),
  })
}

export function useToggleSubtask(taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: string; completed: boolean }) => taskFns.toggleSubtask({ data: vars }),
    onSuccess: (r) =>
      applyToDetail(qc, taskId, (d) => ({
        ...d,
        subtasks: d.subtasks.map((s) => (s.id === r.id ? { ...s, completed: r.completed } : s)),
      })),
    onError: () => resyncDetail(qc, taskId),
  })
}

export function useRenameSubtask(taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: string; title: string }) => taskFns.renameSubtask({ data: vars }),
    onSuccess: (r) =>
      applyToDetail(qc, taskId, (d) => ({
        ...d,
        subtasks: d.subtasks.map((s) => (s.id === r.id ? { ...s, title: r.title } : s)),
      })),
    onError: () => resyncDetail(qc, taskId),
  })
}

export function useDeleteSubtask(taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: string }) => taskFns.deleteSubtask({ data: vars }),
    onSuccess: (r) =>
      applyToDetail(qc, taskId, (d) => ({ ...d, subtasks: d.subtasks.filter((s) => s.id !== r.id) })),
    onError: () => resyncDetail(qc, taskId),
  })
}

export function useAddTaskLink(taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (vars: { url: string }) => taskFns.addTaskLink({ data: { taskId, url: vars.url } }),
    // Re-attaching a URL the task already has returns the existing link.
    onSuccess: (link) =>
      applyToDetail(qc, taskId, (d) => ({
        ...d,
        links: d.links.some((l) => l.id === link.id) ? d.links : [...d.links, link],
      })),
    onError: () => resyncDetail(qc, taskId),
  })
}

export function useDeleteTaskLink(taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: { id: string }) => taskFns.deleteTaskLink({ data: vars }),
    onSuccess: (r) => applyToDetail(qc, taskId, (d) => ({ ...d, links: d.links.filter((l) => l.id !== r.id) })),
    onError: () => resyncDetail(qc, taskId),
  })
}

// ---- Project mutations (optimistic via the collection) ----
// The project dialogs show their own errors and stay open to retry.

export function useCreateProject() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: async (input: ProjectInput) => {
      const tx = projectCollection.insert(draftProject(input))
      await tx.isPersisted.promise
    },
  })
}

export function useUpdateProject() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: async (input: ProjectUpdateInput) => {
      const { id, ...fields } = input
      const tx = projectCollection.update(id, (d) => {
        if (fields.name !== undefined) d.name = fields.name
        if (fields.color !== undefined) d.color = fields.color
        if (fields.icon !== undefined) d.icon = fields.icon
        if (fields.archived !== undefined) d.archived = fields.archived
        if (fields.parentId !== undefined) d.parentId = fields.parentId
      })
      await tx.isPersisted.promise
    },
  })
}

// Archive or bring back a project. Run through the QueryClient (runMutation), as
// its Undo can fire after the menu that started it has gone; a failure rolls
// back and raises the usual toast.
export const setProjectArchivedMutation: MutationOptions<void, Error, { id: string; archived: boolean }> = {
  mutationFn: async ({ id, archived }) => {
    const tx = projectCollection.update(id, (d) => {
      d.archived = archived
    })
    await tx.isPersisted.promise
  },
}

export function useDeleteProject() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: async ({ id }: { id: string }) => {
      const tx = projectCollection.delete(id)
      await tx.isPersisted.promise
    },
  })
}

// ---- Tag mutations (optimistic via the collection) ----
// The tag dialogs show their own errors and stay open to retry.

export function useCreateTag() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: async (input: TagInput): Promise<Tag> => {
      const name = normTagName(input.name)
      const tag: Tag = {
        id: newId('tag'),
        projectId: input.projectId ?? null,
        name,
        color: input.color ?? defaultTagColor(name),
        createdAt: Date.now(),
      }
      const tx = tagCollection.insert(tag)
      await tx.isPersisted.promise
      return tag
    },
  })
}

export function useUpdateTag() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: async ({ id, ...fields }: TagUpdateInput) => {
      const tx = tagCollection.update(id, (d) => {
        if (fields.name !== undefined) d.name = normTagName(fields.name)
        if (fields.color !== undefined) d.color = fields.color
        if (fields.projectId !== undefined) d.projectId = fields.projectId
      })
      await tx.isPersisted.promise
    },
  })
}

// Gone from every chip at once: rows skip an id with no tag behind it. The
// server takes it off the tasks, and the collection mirrors that.
export function useDeleteTag() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: async ({ id }: { id: string }) => {
      const tx = tagCollection.delete(id)
      await tx.isPersisted.promise
    },
  })
}

/**
 * The tags a task save makes (new names in the editor), sent as one request.
 * Not awaited: the task write that carries them waits for them itself
 * (afterRows), and a failed create just leaves the task without them.
 */
export function insertTags(tags: Tag[]): void {
  if (tags.length) void tagCollection.insert(tags).isPersisted.promise.catch(() => {})
}

// ---- Focus sessions (optimistic via the focus collection) ----

// Every session the app holds (the last 60 days, and the live one), newest
// first, minus any deleted behind an Undo toast. `isReady` stays false until
// the collection has loaded: until then the app can't know whether a session
// is already live on another device, and starting one would end it unseen.
export function useFocusSessions(): { sessions: FocusSession[]; isReady: boolean } {
  const { data, isReady } = useLiveQuery((q) => q.from({ s: focusCollection }))
  const hidden = usePendingDeletes()
  const sessions = useMemo(
    () => data.filter((s) => !hidden.has(s.id)).sort((a, b) => b.startedAt - a.startedAt),
    [data, hidden],
  )
  return { sessions, isReady }
}

// The session that's running or paused, if any. Its own narrow live query, for
// the chrome that shows it on every screen.
export function useLiveFocus(): FocusSession | null {
  const { data } = useLiveQuery((q) =>
    q.from({ s: focusCollection }).where(({ s }) => inArray(s.status, ['running', 'paused'])),
  )
  const hidden = usePendingDeletes()
  return data.find((s) => !hidden.has(s.id)) ?? null
}

// A start's id and moment come from the caller, so a Retry sends the same start
// again and the server lands it once.
export type FocusStartVars = Omit<FocusStartInput, 'scratchpad' | 'todoPad'>

// One tap, several rows, one request: end the live session (handing it the
// scratchpad when a focus session ends another, through `pads`, which also
// bring the Todo pad over), drop the break rows and start its open tasks, the
// way the server's batch will, then write back what it returns
// (sendFocusStart).
const startFocusAction = createOptimisticAction<{ vars: FocusStartVars; pads: PadsHandOff | null }>({
  onMutate: ({ vars, pads }) => {
    for (const s of focusCollection.toArray) {
      if (s.kind === 'break') focusCollection.delete(s.id)
      else if (isLive(s)) {
        const ended = applyCommand(s, { type: 'end', at: vars.startedAt })
        const took = pads && { notes: addScratchpadNotes(ended.notes, pads.text) }
        focusCollection.update(s.id, (d) => Object.assign(d, ended, took))
      }
    }
    const tasks = vars.kind === 'focus' ? pickFocusTasks(vars.taskIds, (id) => taskCollection.get(id)?.title) : []
    focusCollection.insert({
      id: vars.id,
      tasks,
      label: tasks.length ? '' : vars.label.trim(),
      kind: vars.kind,
      mode: vars.mode,
      status: 'running',
      plannedSeconds: vars.mode === 'timer' ? vars.plannedSeconds : null,
      startedAt: vars.startedAt,
      pausedAt: null,
      pausedSeconds: 0,
      endedAt: null,
      focusedSeconds: 0,
      notes: '',
    })
    for (const { id } of tasks) {
      if (taskCollection.get(id)?.status === 'open') taskCollection.update(id, (d) => applyStatus(d, 'in_progress'))
    }
  },
  mutationFn: ({ vars, pads }) => sendFocusStart(vars, pads ?? undefined),
})

export const startFocusMutation: MutationOptions<void, Error, FocusStartVars> = {
  mutationFn: async (vars) => {
    // A focus session takes the scratchpad from the focus session it ends and
    // brings the Todo pad over onto it. A break leaves both as they are, the
    // scratchpad to read through the break.
    const focus = vars.kind === 'focus'
    const takes = focus && focusCollection.toArray.some((s) => s.kind === 'focus' && isLive(s))
    const pads = focus ? handOffPads({ takes, starts: true }) : null
    // The Todo pad's list is on the scratchpad now, so that's the one to show.
    if (focus) setFocusPrefs({ padTab: 'scratchpad' })
    try {
      await startFocusAction({ vars, pads }).isPersisted.promise
    } finally {
      // Sent or not, the pads' own saves go on.
      pads?.cancel()
    }
  },
}

export interface FocusCommandVars extends FocusCommand {
  id: string
}

// Pause, resume, stop or a break's +5 min. The row moves at once by the shared
// reducer, and the command itself goes to the server (as mutation metadata)
// for it to settle the same way. Stopping a focus session hands it the
// scratchpad, which goes into its notes.
export const focusCommandMutation: MutationOptions<void, Error, FocusCommandVars> = {
  mutationFn: async ({ id, type, at }) => {
    const current = focusCollection.get(id)
    if (!current) return
    const next = applyCommand(current, { type, at })
    if (next === current) return
    const pad = next.kind === 'focus' && !isLive(next) ? handOffPads({ takes: true }) : undefined
    const meta: FocusMutationMeta = { command: { type, at }, pad }
    const took = pad && { notes: addScratchpadNotes(next.notes, pad.text) }
    try {
      await focusCollection.update(id, { metadata: meta }, (d) => Object.assign(d, next, took)).isPersisted.promise
    } finally {
      // Sent or not, the pad's own saves go on.
      pad?.cancel()
    }
  },
}

export interface FocusUpdateVars {
  id: string
  notes?: string
  /** The tasks it's on, in order. Empty for none, with `label` for words instead. */
  taskIds?: string[]
  label?: string
  /** How long an ended session ran. */
  focusedSeconds?: number
}

// An edit: the notes, the tasks (or a free label), or an ended session's
// length, which moves its end with it as the server does. Tasks and a label
// replace each other, as on the server. Putting a live session on an open task
// starts the task, which arrives with the server's reply.
export const updateFocusMutation: MutationOptions<void, Error, FocusUpdateVars> = {
  mutationFn: async ({ id, ...fields }) => {
    const tx = focusCollection.update(id, (d) => {
      if (fields.notes !== undefined) d.notes = fields.notes
      if (fields.taskIds?.length) {
        d.tasks = pickFocusTasks(fields.taskIds, (id) => taskCollection.get(id)?.title, d.tasks)
        d.label = ''
      } else if (fields.taskIds !== undefined || fields.label !== undefined) {
        d.tasks = []
        if (fields.label !== undefined) d.label = fields.label
      }
      if (fields.focusedSeconds !== undefined) {
        d.focusedSeconds = fields.focusedSeconds
        d.endedAt = d.startedAt + (fields.focusedSeconds + d.pausedSeconds) * 1000
      }
    })
    await tx.isPersisted.promise
  },
}

export const deleteFocusMutation: MutationOptions<void, Error, { id: string }> = {
  mutationFn: async ({ id }) => {
    const tx = focusCollection.delete(id)
    await tx.isPersisted.promise
  },
}

// ---- The Focus pads (the scratchpad and its Todo pad; src/lib/scratchpad.ts) ----

// Whatever's on the pad by the time its turn comes, so a Retry after a failed
// save sends the latest text rather than the one that failed.
export const saveScratchpadMutation: MutationOptions<void, Error, void> = {
  mutationFn: () =>
    scratchpad.push(async (text) => {
      const saved = await sendWhenOnline(() => scratchpadFns.saveScratchpad({ data: { text } }))
      return saved.text
    }),
}

export const saveTodoPadMutation: MutationOptions<void, Error, void> = {
  mutationFn: () =>
    todoPad.push(async (text) => {
      const saved = await sendWhenOnline(() => scratchpadFns.saveTodoPad({ data: { text } }))
      return saved.text
    }),
}

// The server's copy, onto the pad unless an edit there is still to send.
export function pullScratchpadFromServer(): Promise<void> {
  return scratchpad.pull(async () => (await scratchpadFns.fetchScratchpad()).text)
}

export function pullTodoPadFromServer(): Promise<void> {
  return todoPad.pull(async () => (await scratchpadFns.fetchTodoPad()).text)
}

// ---- The Notebook (src/lib/notebook.ts) ----

// The list of notebooks is plain Query, kept up to date from each write's
// answer (setQueryData), never refetched after one. Each page's text lives on
// its pad; the list carries a line of it.
export const notebooksQuery = queryOptions({
  queryKey: ['notebooks'] as const,
  queryFn: () => notebookFns.fetchNotebooks(),
})

function useHiddenNotebooks(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeHiddenNotebooks, getHiddenNotebooks, getHiddenNotebooks)
}

/** Every notebook, the last changed first, less the ones deleted behind an Undo toast. */
export function useNotebooks() {
  const query = useQuery(notebooksQuery)
  const hidden = useHiddenNotebooks()
  const data = useMemo(() => query.data?.filter((n) => !hidden.has(n.id)), [query.data, hidden])
  return { ...query, data }
}

// One notebook's entry in the list, changed in place, and moved to the top when
// it was changed just now.
function patchNotebook(qc: QueryClient, id: string, patch: Partial<NotebookSummary>) {
  qc.setQueryData(notebooksQuery.queryKey, (list) => {
    if (!list) return list
    const next = list.map((n) => (n.id === id ? { ...n, ...patch } : n))
    return next.sort((a, b) => b.updatedAt - a.updatedAt)
  })
}

function summaryOf(n: Notebook): NotebookSummary {
  return { id: n.id, title: n.title, preview: notebookPreview(n.text), createdAt: n.createdAt, updatedAt: n.updatedAt }
}

/** A new, empty notebook, there at once (offline too). Returns its id. */
export function createNotebook(qc: QueryClient): string {
  const id = newId('nb')
  const now = Date.now()
  qc.setQueryData(notebooksQuery.queryKey, (list) => [
    { id, title: '', preview: '', createdAt: now, updatedAt: now },
    ...(list ?? []),
  ])
  void runMutation(
    qc,
    {
      mutationFn: async () => {
        try {
          const made = await inNotebookOrder(id, () => sendWhenOnline(() => notebookFns.createNotebook({ data: { id } })))
          patchNotebook(qc, id, { createdAt: made.createdAt })
        } catch (error) {
          qc.setQueryData(notebooksQuery.queryKey, (list) => list?.filter((n) => n.id !== id))
          throw error
        }
      },
    },
    undefined,
  ).catch(() => {})
  return id
}

export function renameNotebookMutation(qc: QueryClient, id: string): MutationOptions<void, Error, string> {
  return {
    mutationFn: async (title) => {
      const before = qc.getQueryData(notebooksQuery.queryKey)?.find((n) => n.id === id)
      patchNotebook(qc, id, { title })
      try {
        const saved = await inNotebookOrder(id, () =>
          sendWhenOnline(() => notebookFns.renameNotebook({ data: { id, title } })),
        )
        patchNotebook(qc, id, { title: saved.title, updatedAt: saved.updatedAt })
      } catch (error) {
        if (before) patchNotebook(qc, id, { title: before.title })
        throw error
      }
    },
  }
}

export function deleteNotebookMutation(qc: QueryClient, id: string): MutationOptions<void, Error, void> {
  return {
    mutationFn: async () => {
      await inNotebookOrder(id, () => sendWhenOnline(() => notebookFns.deleteNotebook({ data: { id } })))
      qc.setQueryData(notebooksQuery.queryKey, (list) => list?.filter((n) => n.id !== id))
      dropNotebookPad(id)
    },
  }
}

// Send a notebook's page, whatever's on it by the time its turn comes.
export function saveNotebookMutation(qc: QueryClient, id: string): MutationOptions<void, Error, void> {
  return {
    mutationFn: () =>
      notebookPad(id).push(async (text) => {
        const saved = await inNotebookOrder(id, () =>
          sendWhenOnline(() => notebookFns.saveNotebookText({ data: { id, text } })),
        )
        patchNotebook(qc, id, summaryOf(saved))
        return saved.text
      }),
  }
}

// The server's copy of a notebook, onto its pad unless an edit there is still
// to send, and its title into the list.
export function pullNotebookFromServer(qc: QueryClient, id: string): Promise<void> {
  return notebookPad(id).pull(async () => {
    const n = await notebookFns.fetchNotebook({ data: { id } })
    patchNotebook(qc, id, { title: n.title })
    return n.text
  })
}

// ---- Mindmaps (src/lib/mindmap.ts) ----

// Like the Notebook: the list is plain Query, kept up to date from each write's
// answer, never refetched after one. Each map's document lives on its pad; the
// list carries its title, a line of its ideas and how many there are.
export const mindmapsQuery = queryOptions({
  queryKey: ['mindmaps'] as const,
  queryFn: () => mindmapFns.fetchMindmaps(),
})

function useHiddenMindmaps(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeHiddenMindmaps, getHiddenMindmaps, getHiddenMindmaps)
}

/** Every map, the last changed first, less the ones deleted behind an Undo toast. */
export function useMindmaps() {
  const query = useQuery(mindmapsQuery)
  const hidden = useHiddenMindmaps()
  const data = useMemo(() => query.data?.filter((m) => !hidden.has(m.id)), [query.data, hidden])
  return { ...query, data }
}

function patchMindmap(qc: QueryClient, id: string, patch: Partial<MindmapSummary>) {
  qc.setQueryData(mindmapsQuery.queryKey, (list) => {
    if (!list) return list
    const next = list.map((m) => (m.id === id ? { ...m, ...patch } : m))
    return next.sort((a, b) => b.updatedAt - a.updatedAt)
  })
}

function mindmapSummaryOf(m: Mindmap): MindmapSummary {
  return {
    id: m.id,
    title: m.title,
    preview: mindmapPreview(m.nodes),
    nodeCount: countNodes(m.nodes),
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  }
}

/** A new, empty map, there at once (offline too). Returns its id. */
export function createMindmap(qc: QueryClient): string {
  const id = newId('mm')
  markNewMindmap(id)
  const now = Date.now()
  qc.setQueryData(mindmapsQuery.queryKey, (list) => [
    { id, title: '', preview: '', nodeCount: 0, createdAt: now, updatedAt: now },
    ...(list ?? []),
  ])
  void runMutation(
    qc,
    {
      mutationFn: async () => {
        try {
          const made = await inMindmapOrder(id, () => sendWhenOnline(() => mindmapFns.createMindmap({ data: { id } })))
          patchMindmap(qc, id, { createdAt: made.createdAt })
        } catch (error) {
          qc.setQueryData(mindmapsQuery.queryKey, (list) => list?.filter((m) => m.id !== id))
          throw error
        }
      },
    },
    undefined,
  ).catch(() => {})
  return id
}

export function deleteMindmapMutation(qc: QueryClient, id: string): MutationOptions<void, Error, void> {
  return {
    mutationFn: async () => {
      await inMindmapOrder(id, () => sendWhenOnline(() => mindmapFns.deleteMindmap({ data: { id } })))
      qc.setQueryData(mindmapsQuery.queryKey, (list) => list?.filter((m) => m.id !== id))
      dropMindmapPad(id)
    },
  }
}

// Send a map, whatever's on its pad by the time its turn comes.
export function saveMindmapMutation(qc: QueryClient, id: string): MutationOptions<void, Error, void> {
  return {
    mutationFn: () =>
      mindmapPad(id).push(async (text) => {
        const doc = parseDoc(text)
        const saved = await inMindmapOrder(id, () =>
          sendWhenOnline(() => mindmapFns.saveMindmap({ data: { id, title: doc.title, nodes: doc.nodes } })),
        )
        patchMindmap(qc, id, mindmapSummaryOf(saved))
        return serializeDoc(saved)
      }),
  }
}

// The server's copy of a map, onto its pad unless a change there is still to send.
export function pullMindmapFromServer(qc: QueryClient, id: string): Promise<void> {
  return mindmapPad(id).pull(async () => {
    const m = await mindmapFns.fetchMindmap({ data: { id } })
    patchMindmap(qc, id, { title: m.title })
    return serializeDoc(m)
  })
}

// ---- Personal tokens (Settings → Personal tokens) ----

export const tokensQuery = queryOptions({
  queryKey: qk.tokens,
  queryFn: () => tokenFns.fetchTokens(),
  staleTime: 60_000,
})

/** Makes a token. Its plaintext is in the answer, the one time it's shown. */
export function useCreateToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (data: TokenInput) => tokenFns.createToken({ data }),
    meta: { inlineError: true },
    onSuccess: ({ row }) => queryClient.setQueryData<PersonalTokenRow[]>(qk.tokens, (list = []) => [row, ...list]),
  })
}

/** Revokes a token behind an Undo toast: it only reaches the server once the toast closes. */
export function revokeTokenLater(queryClient: QueryClient, token: PersonalTokenRow) {
  const before = queryClient.getQueryData<PersonalTokenRow[]>(qk.tokens) ?? []
  const at = Math.max(0, before.findIndex((t) => t.id === token.id))
  const without = (list: PersonalTokenRow[] = []) => list.filter((t) => t.id !== token.id)
  const restore = () =>
    queryClient.setQueryData<PersonalTokenRow[]>(qk.tokens, (list = []) => {
      const rest = without(list)
      return [...rest.slice(0, at), token, ...rest.slice(at)]
    })
  queryClient.setQueryData<PersonalTokenRow[]>(qk.tokens, without)
  let settled = false
  const send = () => {
    if (settled) return
    settled = true
    tokenFns.revokeToken({ data: { id: token.id } }).then(
      () => queryClient.setQueryData<PersonalTokenRow[]>(qk.tokens, without),
      () => {
        restore()
        toast.error(`Couldn't revoke ${token.label}.`)
      },
    )
  }
  toast(`Revoked ${token.label}`, {
    action: {
      label: 'Undo',
      onClick: () => {
        settled = true
        restore()
      },
    },
    onDismiss: send,
    onAutoClose: send,
  })
}
