// TanStack DB collections, the client-side source of truth for tasks,
// projects, tags and focus sessions. Built on queryCollectionOptions so they
// reuse the existing server functions for both fetching (queryFn) and
// persistence (on* handlers), while adding optimistic mutations and reactive,
// sub-millisecond live queries on top.
//
// Every write costs one server round trip. A handler sends it, writes the
// server's response for that row straight into the collection
// (utils.writeUpsert / writeDelete) and returns `{ refetch: false }`, so nothing
// refetches after a write. Fields that depend on other rows (sub-task counts,
// blockers, a sub-task's project, project badges) are derived on read in
// src/hooks/queries.ts rather than patched here.
//
// Collections are client-only. The `_app` layout route sets `ssr: false` and
// preloads them in its loader (running a collection's sync/preload on the server
// hangs), seeding them from a localStorage snapshot first (see "Local cache"
// below). Everything else (the checklist, links and task detail) stays on plain
// TanStack Query in src/hooks/queries.ts.
import { createCollection } from '@tanstack/react-db'
import {
  DeleteOperationItemNotFoundError,
  UpdateOperationItemNotFoundError,
  queryCollectionOptions,
} from '@tanstack/query-db-collection'
import { QueryCache, QueryClient, focusManager, onlineManager } from '@tanstack/react-query'
import { FOCUS_WINDOW_DAYS } from '@/lib/constants'
import { isNetworkError } from '@/lib/errors'
import { isLive } from '@/lib/focus'
import { buildProjectTree, subtreeIds } from '@/lib/project-tree'
import { inOrder } from '@/lib/row-queue'
import { scratchpad, todoPad, type PadsHandOff } from '@/lib/scratchpad'
import { clearServiceWorkerCache } from '@/lib/service-worker'
import * as taskFns from '@/server/tasks'
import * as projectFns from '@/server/projects'
import * as tagFns from '@/server/tags'
import * as focusFns from '@/server/focus'
import type { TaskUpdateInput } from '@/server/services/tasks'
import type { ProjectUpdateInput } from '@/server/services/projects'
import type { TagUpdateInput } from '@/server/services/tags'
import type { FocusStartInput, FocusUpdateInput, TimerPadsInput } from '@/server/services/focus'
import type { FocusCommand } from '@/lib/focus'
import type { TimerState } from '@/lib/timer'
import type { FocusSession, Project, Tag, Task } from '@/lib/types'

// Dedicated client-side QueryClient for the DB collections. The router keeps its
// own per-request QueryClient for the data that is still SSR'd / plain-Query
// (the checklist, links, task detail); this one only ever runs in the browser.
// Changes made elsewhere (MCP, the hourly recurring cron) arrive through a
// background refetch every time the app regains focus or reconnects, never as a
// side effect of a local write. 'always' because every write-back marks the
// data fresh, and a change made in Claude seconds after a local edit must still
// show up when you come back.
export const dbQueryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: 'always', refetchOnReconnect: 'always' },
  },
  queryCache: new QueryCache({ onError: (error) => signedOutElsewhere(error) }),
})

// The server's session can end while this device still has a cached shell and a
// cached task snapshot, and then the app paints as if nothing happened and every
// write fails. The first refetch that comes back unauthorized throws all of it
// away and goes to the login screen.
let signingOut = false
function signedOutElsewhere(error: unknown): void {
  if (signingOut) return
  if (!(error instanceof Error) || !error.message.includes('UNAUTHORIZED')) return
  signingOut = true
  clearCache()
  clearServiceWorkerCache()
  window.location.assign('/login')
}

const TASKS_KEY = ['tasks']
const PROJECTS_KEY = ['projects']
const TAGS_KEY = ['tags']
const FOCUS_KEY = ['focus']

// ---- Sending a write that may have to wait ----

const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16_000]

// Wait out a backoff, cut short by coming back online.
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const timer = setTimeout(done, ms)
    const unsubscribe = onlineManager.subscribe((online) => {
      if (online) done()
    })
  })
}

function whenOnline(): Promise<void> {
  if (onlineManager.isOnline()) return Promise.resolve()
  return new Promise((resolve) => {
    const unsubscribe = onlineManager.subscribe((online) => {
      if (!online) return
      unsubscribe()
      resolve()
    })
  })
}

/**
 * Send a write, waiting for the network rather than failing on it. Offline it
 * holds until the device is back; a connection that drops mid-flight is retried
 * with a backoff that wakes early on reconnect. Five failed attempts give up,
 * as does any error the server itself returned, and the transaction rolls back.
 *
 * Writes to one row already queue behind each other (`inOrder`), so a tick made
 * in a tunnel keeps every later edit to that task behind it, in order.
 *
 * The wait lives in memory: killing the app before it goes through loses it.
 */
export async function sendWhenOnline<T>(send: () => Promise<T>): Promise<T> {
  await whenOnline()
  for (let attempt = 0; ; attempt++) {
    try {
      return await send()
    } catch (e) {
      if (!isNetworkError(e) || attempt >= RETRY_DELAYS.length) throw e
      await sleep(RETRY_DELAYS[attempt])
      await whenOnline()
    }
  }
}

// Tag creates on their way to the server, by tag id. A save that makes new tags
// inserts them optimistically and then writes the task that carries them at
// once, so the task's request has to wait for the tags' (the server drops an id
// it hasn't seen). TanStack DB runs onInsert before insert() returns, so a
// create is in here before any write that could carry its id.
const sendingTags = new Map<string, Promise<unknown>>()

/**
 * Wait for any tag create still sending that these tag ids refer to. A failed
 * one doesn't hold the write up: the server drops the id, and the row it sends
 * back shows the task without it.
 */
export async function afterRows(ids: readonly string[]): Promise<void> {
  const waits = [...new Set(ids.flatMap((id) => sendingTags.get(id) ?? []))]
  if (waits.length) await Promise.all(waits.map((w) => w.catch(() => {})))
}

// Write a server response into a collection. A refetch still in flight may
// predate the write and would undo it when it lands, so it's dropped first
// (cancelling reverts synchronously, so nothing slips in between). Whatever
// else it was bringing in (an MCP change, say) still matters, so it starts
// again afterwards, now reading data that includes this write.
function writeBack(queryKey: string[], write: () => void): void {
  const interrupted = dbQueryClient.isFetching({ queryKey }) > 0
  void dbQueryClient.cancelQueries({ queryKey })
  write()
  if (interrupted) void dbQueryClient.refetchQueries({ queryKey })
}

// Patch rows in the synced store, skipping any that aren't there yet (an
// optimistic insert the server hasn't confirmed) or anymore.
function patchSynced<T>(collection: { utils: { writeUpdate: (row: Partial<T>) => void } }, rows: Partial<T>[]) {
  for (const row of rows) {
    try {
      collection.utils.writeUpdate(row)
    } catch (e) {
      if (!(e instanceof UpdateOperationItemNotFoundError)) throw e
    }
  }
}

function dropSynced(collection: { utils: { writeDelete: (key: string) => void } }, key: string) {
  try {
    collection.utils.writeDelete(key)
  } catch (e) {
    if (!(e instanceof DeleteOperationItemNotFoundError)) throw e
  }
}

// A sub-tree shares its top-level task's project, and the server moves the whole
// of it along with its head: the top-level task a project move was made on, or
// the task set_parent just nested somewhere new. Give every row under each head
// that head's project in the synced store too. Reads already derive it
// (deriveRelations), but the stored value is what the sidebar counts and a
// project delete's Inbox fallback go by, what a row keeps once it's detached or
// its parent deleted, and what the next refetch is diffed against. Rows already
// right are left alone. Call it inside writeBack.
function carryProject(heads: Task[]): void {
  if (!heads.length) return
  const tree = buildProjectTree(taskCollection.toArray)
  const patches: Pick<Task, 'id' | 'projectId'>[] = []
  for (const head of heads) {
    for (const id of subtreeIds(tree, head.id)) {
      if (id !== head.id && tree.byId.get(id)?.projectId !== head.projectId) {
        patches.push({ id, projectId: head.projectId })
      }
    }
  }
  patchSynced(taskCollection, patches)
}

// Write fields a plain-Query write changed onto a task row (its checklist and
// link counts). Skips a row the server hasn't confirmed yet.
export function patchTask(row: Partial<Task> & Pick<Task, 'id'>): void {
  writeBack(TASKS_KEY, () => patchSynced(taskCollection, [row]))
}

// Write whole rows the server just returned into the collection, what the on*
// handlers do for a single write, for a bulk one that goes out as one request.
// `moved` holds the ids the write gave a new project: a top-level one among them
// took its sub-tree along server-side, so the rows under it follow here too.
export function upsertTasks(rows: Task[], moved: ReadonlySet<string> = new Set()): void {
  writeBack(TASKS_KEY, () => {
    for (const row of rows) taskCollection.utils.writeUpsert(row)
    carryProject(rows.filter((r) => r.parentId === null && moved.has(r.id)))
  })
}

// Relate two tasks (`related` true) or take the link off: one request for both
// rows. It waits for every earlier write to either task, an offline tick on one
// of them say, so the two rows it writes back are never older than those.
export async function sendRelated(id: string, relatedId: string, related: boolean): Promise<void> {
  await inOrder([id, relatedId], async () => {
    const send = related ? taskFns.addRelation : taskFns.removeRelation
    upsertTasks(await sendWhenOnline(() => send({ data: { taskId: id, relatedId } })))
  })
}

// Drop rows a bulk delete removed server-side.
export function removeTasks(ids: string[]): void {
  writeBack(TASKS_KEY, () => {
    for (const id of ids) dropSynced(taskCollection, id)
  })
}

// A stopped repeat: the server deleted the rule and unlinked the tasks it had
// made, which stay as plain tasks. Do the same here.
export function unlinkRule(ruleId: string): void {
  writeBack(TASKS_KEY, () => {
    const linked = taskCollection.toArray.filter((t) => t.recurringId === ruleId)
    patchSynced(taskCollection, linked.map((t) => ({ id: t.id, recurringId: null })))
  })
}

// Swap or drop tag ids on every task, the way a merge or a delete just did
// server-side: `swap` gives what an id becomes, or null to take it off. Rows
// already right are left alone. Call it inside writeBack.
function retag(swap: (tagId: string) => string | null): void {
  const patches: Pick<Task, 'id' | 'tagIds'>[] = []
  for (const t of taskCollection.toArray) {
    const ids = [...new Set(t.tagIds.flatMap((id) => swap(id) ?? []))]
    if (ids.length === t.tagIds.length && ids.every((id, i) => id === t.tagIds[i])) continue
    patches.push({ id: t.id, tagIds: ids })
  }
  patchSynced(taskCollection, patches)
}

export const taskCollection = createCollection(
  queryCollectionOptions({
    // Explicit id so the collection never calls crypto.randomUUID() at
    // construction. This module is imported into the SSR/server bundle (via the
    // route tree), and Cloudflare Workers forbid generating random values in
    // global (module-eval) scope, without an id, createCollection() throws and
    // every SSR request 500s.
    id: 'tasks',
    queryClient: dbQueryClient,
    queryKey: TASKS_KEY,
    queryFn: () => taskFns.fetchTasks({ data: {} }),
    getKey: (t: Task) => t.id,
    onInsert: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const t = m.modified
            await afterRows(t.tagIds)
            const created = await sendWhenOnline(() =>
              taskFns.createTask({
                data: {
                  id: t.id,
                  title: t.title,
                  notes: t.notes,
                  dueDate: t.dueDate,
                  dueTime: t.dueTime,
                  dueWeek: t.dueWeek,
                  priority: t.priority,
                  projectId: t.projectId,
                  parentId: t.parentId,
                  tagIds: t.tagIds,
                  reminders: t.reminders,
                },
              }),
            )
            writeBack(TASKS_KEY, () => taskCollection.utils.writeUpsert(created))
          }),
        ),
      )
      return { refetch: false }
    },
    onUpdate: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const id = String(m.key)
            const c = m.changes as Partial<Task>
            // Re-parenting is its own server operation (it enforces nesting/cycle
            // rules and syncs the child's project), so route parentId changes
            // through set_parent rather than update_task.
            if (c.parentId !== undefined) {
              // Read out here: inside the callback TypeScript drops the
              // narrowing the `!== undefined` above established.
              const parentId = c.parentId
              const moved = await sendWhenOnline(() => taskFns.setParent({ data: { id, parentId } }))
              writeBack(TASKS_KEY, () => {
                taskCollection.utils.writeUpsert(moved)
                carryProject([moved])
              })
              // Detaching leaves the task in the parent's project server-side, so
              // a caller that asked for a different one (the Undo of a
              // cross-project nest) needs a second write. It's top-level again by
              // now, which is the only reason update_task accepts the move
              // (services/tasks.ts rejects it for sub-tasks).
              if (parentId === null && c.projectId !== undefined && c.projectId !== moved.projectId) {
                const saved = await sendWhenOnline(() =>
                  taskFns.updateTask({ data: { id, projectId: c.projectId } }),
                )
                writeBack(TASKS_KEY, () => {
                  taskCollection.utils.writeUpsert(saved)
                  carryProject([saved])
                })
              }
            }
            const patch: TaskUpdateInput = { id }
            if (c.title !== undefined) patch.title = c.title
            if (c.notes !== undefined) patch.notes = c.notes
            if (c.dueDate !== undefined) patch.dueDate = c.dueDate
            if (c.dueTime !== undefined) patch.dueTime = c.dueTime
            // The server drops the time when a write clears the date without naming
            // one, so send the time this row keeps (the editor can keep one).
            else if (c.dueDate === null) patch.dueTime = m.modified.dueTime
            if (c.dueWeek !== undefined) patch.dueWeek = c.dueWeek
            if (c.priority !== undefined) patch.priority = c.priority
            // set_parent already synced the project on a re-parent; only send an
            // explicit project move here. Never for a sub-task: its project is
            // locked to its top-level task's, and the one the editor sends back
            // on every save can be overtaken by a move of the sub-tree, which
            // the server would refuse.
            if (c.projectId !== undefined && c.parentId === undefined && m.modified.parentId === null) {
              patch.projectId = c.projectId
            }
            // `status` carries the done/cancelled distinction; `completed` alone
            // would flatten a cancellation into a completion.
            if (c.status !== undefined) patch.status = c.status
            else if (c.completed !== undefined) patch.completed = c.completed
            if (c.cancelReason !== undefined) patch.cancelReason = c.cancelReason
            if (c.tagIds !== undefined) patch.tagIds = c.tagIds
            if (c.reminders !== undefined) patch.reminders = c.reminders
            if (c.blockedBy !== undefined) patch.blockedBy = c.blockedBy
            // `related` never comes through here. A link changes two rows, so
            // it goes out as a request of its own (sendRelated).
            if (Object.keys(patch).length > 1) {
              await afterRows(patch.tagIds ?? [])
              const saved = await sendWhenOnline(() => taskFns.updateTask({ data: patch }))
              writeBack(TASKS_KEY, () => {
                taskCollection.utils.writeUpsert(saved)
                // Moving a top-level task carries its whole sub-tree along
                // server-side.
                if (patch.projectId !== undefined && saved.parentId === null) carryProject([saved])
              })
            } else if (c.parentId === undefined) {
              // Nothing the server stores changed; keep the local edit.
              taskCollection.utils.writeUpsert(m.modified)
            }
          }),
        ),
      )
      return { refetch: false }
    },
    onDelete: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            await sendWhenOnline(() => taskFns.deleteTask({ data: { id: String(m.key) } }))
            writeBack(TASKS_KEY, () => dropSynced(taskCollection, String(m.key)))
          }),
        ),
      )
      // The server also orphans the task's children and drops its blocker
      // edges. Reads already treat a missing parent or blocker as gone
      // (deriveRelations), so there is nothing else to write.
      return { refetch: false }
    },
  }),
)

export const projectCollection = createCollection(
  queryCollectionOptions({
    id: 'projects',
    queryClient: dbQueryClient,
    queryKey: PROJECTS_KEY,
    // Archived ones too, so the Archived screen can list them and bring one back.
    // useProjects leaves them out of everything else.
    queryFn: () => projectFns.fetchProjects({ data: { includeArchived: true } }),
    getKey: (p: Project) => p.id,
    onInsert: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const p = m.modified
            const created = await sendWhenOnline(() =>
              projectFns.createProject({
                data: { id: p.id, name: p.name, color: p.color, icon: p.icon, parentId: p.parentId },
              }),
            )
            // Carries the real position (max + 1) the optimistic row guessed at.
            writeBack(PROJECTS_KEY, () => projectCollection.utils.writeUpsert(created))
          }),
        ),
      )
      return { refetch: false }
    },
    onUpdate: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const c = m.changes as Partial<Project>
            const patch: ProjectUpdateInput = { id: String(m.key) }
            if (c.name !== undefined) patch.name = c.name
            if (c.color !== undefined) patch.color = c.color
            if (c.icon !== undefined) patch.icon = c.icon
            if (c.archived !== undefined) patch.archived = c.archived
            if (c.parentId !== undefined) patch.parentId = c.parentId
            const saved = await sendWhenOnline(() => projectFns.updateProject({ data: patch }))
            writeBack(PROJECTS_KEY, () => projectCollection.utils.writeUpsert(saved))
          }),
        ),
      )
      return { refetch: false }
    },
    onDelete: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const id = String(m.key)
            const res = await sendWhenOnline(() => projectFns.deleteProject({ data: { id } }))
            writeBack(PROJECTS_KEY, () => {
              dropSynced(projectCollection, id)
              // Its sub-projects move up a level server-side; do the same here.
              const children = projectCollection.toArray.filter((p) => p.parentId === id)
              patchSynced(projectCollection, children.map((p) => ({ id: p.id, parentId: m.original.parentId })))
            })
            // Its tags moved up a level too, some merging into a tag by the same
            // name there: exactly what the server says it did, nothing guessed.
            const into = new Map(res.tagMerges.map((t) => [t.from, t.into] as const))
            writeBack(TAGS_KEY, () => {
              patchSynced(tagCollection, res.tagMoves)
              for (const from of into.keys()) dropSynced(tagCollection, from)
            })
            // Its tasks fall back to the Inbox server-side; do the same here. A
            // merged tag's tasks carry the tag it merged into.
            writeBack(TASKS_KEY, () => {
              const moved = taskCollection.toArray.filter((t) => t.projectId === id)
              patchSynced(taskCollection, moved.map((t) => ({ id: t.id, projectId: null })))
              if (into.size) retag((tagId) => into.get(tagId) ?? tagId)
            })
          }),
        ),
      )
      return { refetch: false }
    },
  }),
)

// ---- Tags ----
// Every tag the user has, in every scope: the editor's picker offers some of
// them, but any task can carry any of them.
export const tagCollection = createCollection(
  queryCollectionOptions({
    id: 'tags',
    queryClient: dbQueryClient,
    queryKey: TAGS_KEY,
    queryFn: () => tagFns.fetchTags(),
    getKey: (t: Tag) => t.id,
    // Tags are made in batches (a save with three new names), so one insert
    // sends one request for the lot.
    onInsert: async ({ transaction }) => {
      const rows = transaction.mutations.map((m) => m.modified)
      const sending = sendWhenOnline(() =>
        tagFns.createTags({
          data: { tags: rows.map((t) => ({ id: t.id, name: t.name, color: t.color, projectId: t.projectId })) },
        }),
      )
      for (const t of rows) sendingTags.set(t.id, sending)
      try {
        const created = await sending
        writeBack(TAGS_KEY, () => {
          for (const t of created) tagCollection.utils.writeUpsert(t)
        })
      } finally {
        for (const t of rows) if (sendingTags.get(t.id) === sending) sendingTags.delete(t.id)
      }
      return { refetch: false }
    },
    onUpdate: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const c = m.changes as Partial<Tag>
            const patch: TagUpdateInput = { id: String(m.key) }
            // A tag still being created goes out first.
            await afterRows([patch.id])
            if (c.name !== undefined) patch.name = c.name
            if (c.color !== undefined) patch.color = c.color
            if (c.projectId !== undefined) patch.projectId = c.projectId
            const saved = await sendWhenOnline(() => tagFns.updateTag({ data: patch }))
            writeBack(TAGS_KEY, () => tagCollection.utils.writeUpsert(saved))
          }),
        ),
      )
      return { refetch: false }
    },
    onDelete: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const id = String(m.key)
            await afterRows([id])
            await sendWhenOnline(() => tagFns.deleteTag({ data: { id } }))
            writeBack(TAGS_KEY, () => dropSynced(tagCollection, id))
            // It came off every task server-side; do the same here.
            writeBack(TASKS_KEY, () => retag((tagId) => (tagId === id ? null : tagId)))
          }),
        ),
      )
      return { refetch: false }
    },
  }),
)

// ---- Focus sessions ----
// The last 60 days of the Focus timer, plus the live session however old it
// is: enough for the history and the week's stats, and a bounded list. MCP
// reads everything instead.
const FOCUS_WINDOW_MS = FOCUS_WINDOW_DAYS * 24 * 60 * 60_000

/** What an update to a focus row carries when it's a tap rather than an edit. */
export interface FocusMutationMeta extends Record<string, unknown> {
  command?: FocusCommand
  /** The scratchpad, handed to a focus session the tap ends. */
  pad?: PadsHandOff
}

// A start goes out through an optimistic action instead (sendFocusStart), since
// one tap writes several rows: the new session, the one it ends, the breaks it
// clears and the tasks it starts. So there's no onInsert. An update is either a
// tap (Pause, Resume, Stop, a break's +5 min), sent as the command it was so the
// server settles it with the same reducer, or an edit to the notes, the tasks or
// the length. A tap that ends a focus session carries the scratchpad, which the
// session takes into its notes.
export const focusCollection = createCollection(
  queryCollectionOptions({
    id: 'focus',
    queryClient: dbQueryClient,
    queryKey: FOCUS_KEY,
    queryFn: () =>
      focusFns.fetchFocusSessions({ data: { since: Date.now() - FOCUS_WINDOW_MS, includeLive: true } }),
    getKey: (s: FocusSession) => s.id,
    onUpdate: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            const id = String(m.key)
            const { command, pad } = (m.metadata as FocusMutationMeta | undefined) ?? {}
            if (command) {
              const send = () =>
                sendWhenOnline(() => focusFns.sendFocusCommand({ data: { id, ...command, scratchpad: pad?.edit } }))
              const saved = pad
                ? await pad.send(send, (s) => ({ notes: s && !isLive(s) ? [s.notes] : [] }))
                : await send()
              // Null: deleted on another device, so it goes here too, quietly.
              writeBack(FOCUS_KEY, () =>
                saved ? focusCollection.utils.writeUpsert(saved) : dropSynced(focusCollection, id),
              )
              return
            }
            const c = m.changes as Partial<FocusSession>
            const patch: FocusUpdateInput = { id }
            if (c.notes !== undefined) patch.notes = c.notes
            if (c.tasks !== undefined) patch.taskIds = c.tasks.map((t) => t.id)
            if (c.label !== undefined) patch.label = c.label
            if (c.focusedSeconds !== undefined) patch.focusedSeconds = c.focusedSeconds
            const res = await sendWhenOnline(() => focusFns.updateFocusSession({ data: patch }))
            writeBack(FOCUS_KEY, () =>
              res ? focusCollection.utils.writeUpsert(res.session) : dropSynced(focusCollection, id),
            )
            // Putting a live session on open tasks started them.
            if (res?.tasks.length) upsertTasks(res.tasks)
          }),
        ),
      )
      return { refetch: false }
    },
    onDelete: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          inOrder(String(m.key), async () => {
            await sendWhenOnline(() => focusFns.deleteFocusSession({ data: { id: String(m.key) } }))
            writeBack(FOCUS_KEY, () => dropSynced(focusCollection, String(m.key)))
          }),
        ),
      )
      return { refetch: false }
    },
  }),
)

// Send a start, then write back everything it changed server-side: the new
// row, the session it ended (with the scratchpad `pads` handed it), the break
// rows it cleared, the tasks it started and, for focus, both pads, the Todo
// pad brought over onto the scratchpad.
export async function sendFocusStart(input: FocusStartInput, pads?: PadsHandOff): Promise<void> {
  const send = () =>
    sendWhenOnline(() =>
      focusFns.startFocusSession({ data: { ...input, scratchpad: pads?.edit, todoPad: pads?.todoEdit } }),
    )
  const res = pads ? await pads.send(send, (r) => ({ notes: r.ended.map((s) => s.notes), pads: r.pads })) : await send()
  writeBack(FOCUS_KEY, () => {
    for (const s of [res.session, ...res.ended]) focusCollection.utils.writeUpsert(s)
    for (const id of res.removed) dropSynced(focusCollection, id)
  })
  if (res.tasks.length) upsertTasks(res.tasks)
}

// A Timer tap that hands the pads on: the run it ended lands in History, and
// the pads settle on what the server has. The row wasn't written optimistically,
// since the only screen that shows it is another one. Resolves to the timer as
// the server has it.
export async function sendTimerPads(
  input: Omit<TimerPadsInput, 'scratchpad' | 'todoPad'>,
  pads: PadsHandOff,
): Promise<TimerState | null> {
  const send = () =>
    sendWhenOnline(() =>
      focusFns.handTimerPads({ data: { ...input, scratchpad: pads.edit, todoPad: pads.todoEdit } }),
    )
  const { session, timer } = await pads.send(send, (r) => ({
    notes: r.session ? [r.session.notes] : [],
    pads: r.pads,
  }))
  if (session) writeBack(FOCUS_KEY, () => focusCollection.utils.writeUpsert(session))
  return timer
}

// A focus countdown's end, rung on a page that's on screen: tells the server,
// so the cron doesn't push it to every device as well. Nothing on screen
// changes, so there's nothing to write back, and if it doesn't get through
// the push just goes out.
export function sendFocusTimeUp(id: string, at: number): void {
  void focusFns.acknowledgeFocusTimeUp({ data: { id, at } }).catch(() => {})
}

// ---- Local cache ----
// The last tasks, projects, tags and focus sessions the server sent, kept in
// localStorage so opening the app again paints them straight away instead of
// waiting on the network.
// It's only a first frame: the snapshot goes into the query cache already stale,
// so each collection refetches the moment it starts and reconciles whatever
// changed since (a task added over MCP, say). It's keyed on the data types (a
// deploy that reshapes a Task drops it; see vite.config.ts) and on the user.
const CACHE_KEY = 'todo:cache'
const CACHE_MAX_AGE = 7 * 24 * 60 * 60_000 // a week

interface CacheSnapshot {
  version: string
  savedAt: number
  tasks: Task[]
  projects: Project[]
  tags: Tag[]
  /** Missing until the focus collection first loads. */
  focus?: FocusSession[]
}

// Whose tasks are being cached: unset until the first load, null once caching is
// off for this page. After a sign-out the collections still hold that session's
// rows in memory, so nothing is cached again until a full reload.
let cacheOwner: string | null | undefined

function startCache(userId: string): void {
  if (cacheOwner !== undefined) {
    // Already caching for this user, or off for this page. Anyone else signing
    // in here would get the previous account's in-memory rows saved under their
    // name, so stay off.
    if (cacheOwner !== userId) clearCache()
    return
  }
  cacheOwner = userId
  const version = `${__TYPES_HASH__}:${userId}`
  const cached = readCache()
  // The focus sessions last saved. The focus collection loads on its own time
  // (see preloadData), so a save before it has kept these rather than none.
  let focus: FocusSession[] | undefined
  if (cached?.version === version && Date.now() - cached.savedAt < CACHE_MAX_AGE) {
    // updatedAt 0 makes the rows stale on arrival, so the refetch always runs.
    dbQueryClient.setQueryData(TASKS_KEY, cached.tasks, { updatedAt: 0 })
    dbQueryClient.setQueryData(PROJECTS_KEY, cached.projects, { updatedAt: 0 })
    dbQueryClient.setQueryData(TAGS_KEY, cached.tags, { updatedAt: 0 })
    if (cached.focus) dbQueryClient.setQueryData(FOCUS_KEY, cached.focus, { updatedAt: 0 })
    focus = cached.focus
  }
  // Save after each successful fetch or direct write, at most once a second.
  let timer: ReturnType<typeof setTimeout> | undefined
  dbQueryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || timer) return
    timer = setTimeout(() => {
      timer = undefined
      const tasks = dbQueryClient.getQueryData<Task[]>(TASKS_KEY)
      const projects = dbQueryClient.getQueryData<Project[]>(PROJECTS_KEY)
      const tags = dbQueryClient.getQueryData<Tag[]>(TAGS_KEY)
      focus = dbQueryClient.getQueryData<FocusSession[]>(FOCUS_KEY) ?? focus
      // All three or none: a collection that hasn't loaded yet, or was
      // garbage-collected, keeps the last snapshot instead of saving it as empty.
      if (cacheOwner === userId && tasks && projects && tags) {
        const snapshot = { version, savedAt: Date.now(), tasks, projects, tags, focus }
        whenIdle(() => {
          if (cacheOwner === userId) writeCache(snapshot)
        })
      }
    }, 1000)
  })
}

// The assistant changed rows on the server, from this tab. The app's own writes
// put the server's response back into the collections; the assistant's come
// in by fetching the lists again, the way a change from MCP does on focus.
export async function refetchLists(): Promise<void> {
  await Promise.all([
    taskCollection.utils.refetch(),
    projectCollection.utils.refetch(),
    tagCollection.utils.refetch(),
    focusCollection.utils.refetch(),
  ])
}

// Sign-out: stop saving and delete the snapshot so the tasks don't stay on the device.
export function clearCache(): void {
  cacheOwner = null
  removeCache()
}

function readCache(): CacheSnapshot | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    return raw ? (JSON.parse(raw) as CacheSnapshot) : null
  } catch {
    return null
  }
}

// Serializing every task is a long task of its own, and it lands about when a
// tick's row is folding. Safari has no requestIdleCallback, so it gets a timeout.
function whenIdle(run: () => void): void {
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 2000 })
  else setTimeout(run, 300)
}

function writeCache(snapshot: CacheSnapshot): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot))
  } catch {
    // Over quota: no snapshot beats one that silently stops updating.
    removeCache()
  }
}

function removeCache(): void {
  try {
    window.localStorage.removeItem(CACHE_KEY)
  } catch {
    // Storage is blocked, so nothing was stored.
  }
}

let mounted = false

// Preload the task, project and tag collections. Called from the `_app` route
// loader (ssr: false) so a screen's data is ready before it renders instead of
// flashing empty while the collections sync. With a cached snapshot that's
// immediate; without one it waits on the network. Idempotent: once loaded,
// later calls resolve immediately.
export async function preloadData(userId?: string): Promise<void> {
  if (!mounted) {
    mounted = true
    // TanStack Query only treats a tab switch (visibilitychange) as regaining
    // focus. Also count clicking back into a window that stayed visible the
    // whole time, like Todo open next to Claude.
    focusManager.setEventListener((onFocus) => {
      const listener = () => onFocus()
      window.addEventListener('visibilitychange', listener, false)
      window.addEventListener('focus', listener, false)
      return () => {
        window.removeEventListener('visibilitychange', listener)
        window.removeEventListener('focus', listener)
      }
    })
    // Hook the client up to those focus and online events. A QueryClientProvider
    // would do this, but this client has none, so without it no focus or
    // reconnect refetch would ever fire.
    dbQueryClient.mount()
  }
  if (userId) {
    startCache(userId)
    // This device's pads, so a focus session that ends or starts from anywhere
    // in the app takes an edit to them that hasn't gone out yet.
    scratchpad.get(userId)
    todoPad.get(userId)
  }
  // Focus sessions load alongside without holding the app up: only the Focus
  // screen needs them first (preloadFocus), and everything else that reads them
  // (the live pill, the sidebar's timer) can wait a moment.
  void focusCollection.preload().catch(() => {})
  await Promise.all([taskCollection.preload(), projectCollection.preload(), tagCollection.preload()])
}

// The Focus screen's loader: everything preloadData loads, with the sessions
// ready too before it paints.
export async function preloadFocus(userId?: string): Promise<void> {
  await Promise.all([preloadData(userId), focusCollection.preload()])
}
