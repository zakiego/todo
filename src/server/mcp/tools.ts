// MCP tool registry. Each tool validates its arguments with a Zod schema (also
// advertised as JSON Schema) and delegates to the shared services layer, scoped
// to the authenticated user.
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { projects, tasks, user } from '@/db/schema'
import * as tasksSvc from '../services/tasks'
import * as projectsSvc from '../services/projects'
import * as settingsSvc from '../services/settings'
import * as recurringSvc from '../services/recurring'
import * as focusSvc from '../services/focus'
import * as scratchpadSvc from '../services/scratchpad'
import * as notebookSvc from '../services/notebook'
import * as mindmapSvc from '../services/mindmap'
import * as timerSvc from '../services/timer-control'
import * as tagsSvc from '../services/tags'
import { TASK_STATUSES } from '@/lib/constants'
import { isValidTimezone, startOfWeek, todayInTimezone } from '@/lib/date'
import type { Task } from '@/lib/types'
import { PLAYBOOK } from './playbook'

export interface ToolCtx {
  db: DB
  userId: string
  // Raw D1 handle for the read-only `query` tool (parameterised statements).
  d1: D1Database
}

export interface ToolDef {
  name: string
  description: string
  schema: z.ZodType
  handler: (ctx: ToolCtx, args: unknown) => Promise<unknown>
}

// Tool inputs are strict (unknown keys are rejected) so a foreign or misspelled
// parameter fails loudly instead of being silently dropped. Handlers parse the
// same schema object they advertise.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const empty = z.object({})
const idInput = z.strictObject({ id: z.string().describe('Resource id.') })
const completeInput = z.strictObject({
  id: z.string(),
  completed: z.boolean().optional().default(true).describe('false to un-complete.'),
})
const completeTaskInput = completeInput.extend({
  status: z
    .enum(TASK_STATUSES)
    .optional()
    .describe(
      'Explicit target status. Use "cancelled" to close a task that was abandoned rather than finished: ' +
        'it leaves the open lists and the agenda but is never counted as done. "in_progress" marks the task ' +
        'as the one being worked on right now (still open). Wins over `completed`.',
    ),
  reason: z.string().max(500).optional().describe('Why it was cancelled (only kept with status "cancelled").'),
  completeSubtasks: z
    .boolean()
    .optional()
    .default(false)
    .describe('When completing: also complete any open checklist subtasks (default leaves them untouched).'),
  completeChildren: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'When completing: also complete every open sub-task / child issue under it, at any depth (default leaves ' +
        'them untouched).',
    ),
})
const deleteTaskInput = z.strictObject({
  id: z.string().describe('Task id.'),
  deleteChildren: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Cascade-delete this task's whole sub-tree too, at any depth. Default false: its direct sub-tasks go back " +
        'to top-level, each keeping its own sub-tasks.',
    ),
})
const setTimezoneInput = z.strictObject({ timezone: z.string().min(1).describe('IANA timezone name.') })
const listProjectsInput = z.strictObject({ includeArchived: z.boolean().optional().default(false) })
const reorderTasksInput = z.strictObject({
  orderedIds: z.array(z.string()).min(1).max(500).describe('Task ids in the desired order.'),
})
const reorderProjectsInput = z.strictObject({
  orderedIds: z.array(z.string()).min(1).max(200).describe('Project ids in the desired order.'),
})
const renameTagInput = z.strictObject({
  from: z.string().min(1).describe('Current tag name (case-insensitive).'),
  to: z.string().min(1).max(31).describe('New tag name.'),
})
const deleteTagInput = z
  .strictObject({
    tag: z.string().min(1).optional().describe('The tag to delete, by name (case-insensitive).'),
    id: z.string().optional().describe('The tag to delete, by id (list_tags). Needed when a name is in several scopes.'),
  })
  .refine((a) => (a.tag === undefined) !== (a.id === undefined), { message: 'Pass either `tag` or `id`.' })
const searchTasksInput = z.strictObject({
  query: z
    .string()
    .min(1)
    .describe('Substring to look for in titles, notes and tag names ("#inp" finds tasks tagged #input).'),
  limit: z.number().int().positive().max(200).optional(),
})
const runRecurringInput = z.strictObject({ date: z.string().regex(ISO_DATE).optional() })
const agendaInput = z.strictObject({
  date: z.string().regex(ISO_DATE).optional(),
  timezone: z.string().optional().describe('IANA timezone override for resolving "today".'),
  includeBlocked: z
    .boolean()
    .optional()
    .default(false)
    .describe('Keep blocked tasks in overdue[]/today[] instead of splitting them into blocked[].'),
})

// Resolve the timezone for a call: explicit override > account setting ('UTC'
// until set_timezone is called).
async function resolveTimezone(db: DB, userId: string, override?: string): Promise<string> {
  if (override) {
    if (!isValidTimezone(override)) throw new Error(`Unknown IANA timezone: "${override}".`)
    return override
  }
  return settingsSvc.getTimezone(db, userId)
}

// Relating two tasks hands both back (the app writes each one into its list);
// the tools answer with the one the call named first.
function taskOf(rows: Task[], id: string): Task {
  const task = rows.find((t) => t.id === id)
  if (!task) throw new Error('Task not found')
  return task
}

// ---- read-only SQL (the `query` tool) ----
const MAX_QUERY_ROWS = 1000
// Off-limits whatever the WHERE says. push_subscriptions holds each browser's
// push endpoint and encryption keys, which no analytics question needs. The
// assistant's conversations hold whole tool results and are no analytics
// question either. deleted_records is the changes feed's tombstones, which no
// analytics question needs. mcp_servers holds the sealed tokens for the other
// MCP servers the assistant uses. dbstat and sqlite_dbpage are SQLite virtual tables
// that read pages across every account.
export const BLOCKED_TABLES = [
  'user',
  'session',
  'account',
  'verification',
  'mcp_tokens',
  'oauth_client',
  'oauth_resource',
  'oauth_client_resource',
  'oauth_refresh_token',
  'oauth_access_token',
  'oauth_consent',
  'oauth_client_assertion',
  'jwks',
  'push_subscriptions',
  'timers',
  'timer_alerts',
  'chat_threads',
  'chat_messages',
  'mcp_servers',
  'deleted_records',
  'dbstat',
  'sqlite_dbpage',
]
export const USER_SCOPED_TABLES = [
  'tasks',
  'tags',
  'task_tags',
  'subtasks',
  'task_links',
  'task_dependencies',
  'task_relations',
  'projects',
  'user_prefs',
  'recurring_rules',
  'reminder_sends',
  'focus_sessions',
  'scratchpads',
  'todo_pads',
  'notebooks',
  'mindmaps',
]

function stripLeadingComments(sql_: string): string {
  let prev: string
  let s = sql_
  do {
    prev = s
    s = s.replace(/^\s+/, '').replace(/^--[^\n]*\n?/, '').replace(/^\/\*[\s\S]*?\*\//, '')
  } while (s !== prev)
  return s
}

function hasWord(sql_: string, word: string): boolean {
  return new RegExp(`\\b${word}\\b`, 'i').test(sql_)
}

export function sanitizeSelect(input: string): string {
  const s = stripLeadingComments(input).trimEnd()
  if (!/^select\b/i.test(s)) {
    throw new Error('Only a single read-only SELECT is allowed (no WITH / INSERT / UPDATE / DELETE / DDL).')
  }
  const single = s.replace(/;\s*$/, '')
  if (single.includes(';')) throw new Error('Only one statement is allowed. Remove the ";".')
  const blocked = BLOCKED_TABLES.find((t) => hasWord(single, t))
  if (blocked) throw new Error(`Table "${blocked}" is not queryable through this tool.`)
  // A schema-qualified name reads the real table past the CTEs scopeQuery puts
  // in front, so no schema may be named. SQLite identifiers can't be split or
  // escaped, so refusing the whole words covers every spelling (main.t,
  // "main"."t", MAIN/**/.t). This runs on the user's SQL, before the prefix
  // (which says `main.` itself) is added.
  const schema = ['main', 'temp'].find((w) => hasWord(single, w))
  if (schema) {
    throw new Error(
      `"main" and "temp" can't appear in a query, not even inside a string: name tables without a schema (tasks, not main.tasks).`,
    )
  }
  return single
}

// In SQLite a CTE shadows the table of the same name everywhere in the
// statement, subqueries included, so with these in front every user-scoped
// table in the caller's SELECT holds only the caller's rows. Only a schema-
// qualified name reaches past them, which sanitizeSelect refuses. The body
// must say `main.` or SQLite reports a circular reference. An unused CTE is
// never run, and a used one keeps its index. The names are constants, not user
// input. Each one adds a bound parameter (bindUid), toward D1's limit of 100.
const SCOPE_PREFIX =
  'WITH ' + USER_SCOPED_TABLES.map((t) => `${t} AS (SELECT * FROM main.${t} WHERE user_id = :uid)`).join(', ') + ' '

export function scopeQuery(single: string): string {
  return SCOPE_PREFIX + single
}

function bindUid(sql_: string, uid: string): { text: string; binds: string[] } {
  const binds: string[] = []
  const text = sql_.replace(/:uid\b/g, () => {
    binds.push(uid)
    return '?'
  })
  return { text, binds }
}

const querySchema = z.strictObject({
  sql: z
    .string()
    .min(1)
    .describe(
      'One read-only SQL SELECT over your own data (Cloudflare D1 / SQLite). Scope user-owned tables with ' +
        'the :uid placeholder, e.g. "SELECT priority, COUNT(*) AS n FROM tasks WHERE user_id = :uid AND completed = 0 GROUP BY priority". ' +
        'Queryable tables (all scoped by user_id): tasks, tags (id, name, color, project_id: null = universal, ' +
        'else the project it belongs to), task_tags (task_id, tag_id; join tags for the name, e.g. "JOIN tags g ' +
        'ON g.id = tt.tag_id"), subtasks, task_links, task_dependencies (task_id, blocked_by_id), ' +
        'task_relations (task_id, related_id: one row per related pair with either task in either column, so ' +
        'match a task against both), projects, ' +
        'user_prefs, recurring_rules (tag_ids = a JSON array of tag ids), focus_sessions ' +
        '(the Focus timer: tasks = a JSON array of {id, title} for the tasks it was on, titles as they were ' +
        'when picked, e.g. "FROM focus_sessions f, json_each(f.tasks) j" with json_extract(j.value, \'$.id\'); ' +
        'label = the words typed instead of a task; kind \'focus\'|\'break\'|\'timer\', mode \'timer\'|\'stopwatch\', ' +
        'status, planned_seconds, started_at, ended_at, focused_seconds (settled when a session ends), notes; ' +
        'filter kind = \'focus\', breaks are transient and a timer row is a finished run of the countdown ' +
        'Timer: planned_seconds = its length, focused_seconds = how long it ran). ' +
        'Columns are snake_case (due_date, due_time, due_week (the Monday of the week a task is planned for, ' +
        'when it has no day), project_id, parent_id, status, completed, completed_at, ' +
        'cancelled_at, cancel_reason, created_at). projects.parent_id is a sub-project\'s parent project (null = top ' +
        'level). Split finished from abandoned with status (\'open\'|\'in_progress\'|\'done\'|\'cancelled\'); ' +
        '`completed` is 1 for both done and cancelled. Returns up to 1000 rows.',
    ),
})

export const TOOLS: ToolDef[] = [
  {
    name: 'whoami',
    description:
      'Return the account this token is scoped to, plus counts (projects, open tasks, in-progress tasks, ' +
      'completed tasks, cancelled tasks). `openTasks` counts everything still actionable, in-progress ones ' +
      'included; `inProgressTasks` is how many of those are being worked on right now. `completedTasks` ' +
      'counts finished work only, abandoned tasks land in `cancelledTasks`. Useful to confirm authentication.',
    schema: empty,
    async handler({ db, userId }) {
      const [u] = await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(eq(user.id, userId))
      const [{ projectCount } = { projectCount: 0 }] = await db
        .select({ projectCount: sql<number>`count(*)` })
        .from(projects)
        .where(eq(projects.userId, userId))
      // Counted per status, not per `completed`: a cancelled task is closed but
      // was never done, and folding the two together is what made the completed
      // count overstate finished work.
      const statusCounts = await db
        .select({ status: tasks.status, n: sql<number>`count(*)` })
        .from(tasks)
        .where(eq(tasks.userId, userId))
        .groupBy(tasks.status)
      const countOf = (s: string) => Number(statusCounts.find((r) => r.status === s)?.n ?? 0)
      return {
        ...(u ?? { id: userId }),
        timezone: await settingsSvc.getTimezone(db, userId),
        projects: Number(projectCount),
        openTasks: countOf('open') + countOf('in_progress'),
        inProgressTasks: countOf('in_progress'),
        completedTasks: countOf('done'),
        cancelledTasks: countOf('cancelled'),
      }
    },
  },
  {
    name: 'get_playbook',
    description:
      'Read this first: the house rules for working with this to-do list (ids, required fields, cancelling ' +
      'vs completing, week-level dates, Focus and Timer). Call it once per conversation before your first ' +
      'write. Returns the playbook as Markdown, headed by its version.',
    schema: empty,
    async handler() {
      return PLAYBOOK
    },
  },
  {
    name: 'set_timezone',
    description:
      'Set the account timezone (IANA name, e.g. "Asia/Makassar"). It anchors server-side "today": the ' +
      'agenda default date and recurrence generation. Defaults to UTC until set.',
    schema: setTimezoneInput,
    async handler({ db, userId }, args) {
      const { timezone } = setTimezoneInput.parse(args)
      return settingsSvc.setTimezone(db, userId, timezone)
    },
  },
  {
    name: 'list_projects',
    description:
      'List your projects (lists) in sidebar order. Each carries `parentId` (null = top level; sub-projects nest ' +
      "to any depth) and `activeCount`, the count of its own open tasks (its sub-projects' tasks not included). " +
      'Archived projects, and every sub-project under one, are excluded unless includeArchived is true.',
    schema: listProjectsInput,
    async handler({ db, userId }, args) {
      const { includeArchived } = listProjectsInput.parse(args ?? {})
      return projectsSvc.listProjects(db, userId, { includeArchived })
    },
  },
  {
    name: 'create_project',
    description:
      'Create a project (list) to group tasks. Optional color + icon. Pass `parentId` (a project id) to create ' +
      'it as a sub-project, at any depth.',
    schema: projectsSvc.projectInput,
    async handler({ db, userId }, args) {
      return projectsSvc.createProject(db, userId, projectsSvc.projectInput.parse(args))
    },
  },
  {
    name: 'update_project',
    description:
      'Update a project. Only provided fields change. Set archived to hide it with its sub-projects, or false to ' +
      'restore it; its tasks stay put. `parentId` moves it ' +
      'under another project (its own sub-projects come along), or null moves it to the top level; moving it ' +
      'under itself or one of its own sub-projects is rejected.',
    schema: projectsSvc.projectUpdateInput,
    async handler({ db, userId }, args) {
      return projectsSvc.updateProject(db, userId, projectsSvc.projectUpdateInput.parse(args))
    },
  },
  {
    name: 'delete_project',
    description:
      'Delete a project. Its tasks are kept and moved to the Inbox (project_id becomes null); ' +
      'recurring rules templated on it fall back to the Inbox too. Its sub-projects move up one level, to its ' +
      'parent (or the top level), and keep their own tasks. Its tags move up the same way, to its parent ' +
      "project or else universal, staying on every task; one whose name is taken there merges into that tag. " +
      'Returns { id, tagMoves[{ id, projectId }], tagMerges[{ from, into }] }.',
    schema: idInput,
    async handler({ db, userId }, args) {
      return projectsSvc.deleteProject(db, userId, idInput.parse(args).id)
    },
  },
  {
    name: 'list_tasks',
    description:
      'List tasks, agenda-ordered (in progress first, then the rest of the open ones, then by due date + time). ' +
      'Optional filters: projectId (null = Inbox; ' +
      "add includeSubprojects=true to match the project's sub-projects too, at any depth), " +
      'parentId (null = only top-level tasks, or a task id = its direct sub-tasks), status ' +
      '(open|in_progress|done|cancelled, or an array), completed (false = open *and* in progress, ' +
      'true = done *and* cancelled), dueDate, dueBefore, dueAfter, dueWeek, tags[] (names; a name matches its ' +
      'tag in any scope) and/or tagIds[] + tagMode (any|all), search (titles, notes and tag names), priority, ' +
      'noDueDate, hasOpenSubtasks, blocked, limit. The date filters only ' +
      'match dated tasks; dueWeek (any day in the week) finds the ones planned for a whole week, and ' +
      'noDueDate=true means no date and no week. A week-level task sorts after its week\'s dated tasks. Each ' +
      'task carries its status + tagIds and tag names + subtask counts + child-task (sub-task) counts + ' +
      'blockedBy/blocks ids + related ids.',
    schema: tasksSvc.taskFilterInput,
    async handler({ db, userId }, args) {
      return tasksSvc.listTasks(db, userId, tasksSvc.taskFilterInput.parse(args ?? {}))
    },
  },
  {
    name: 'get_task',
    description:
      'Fetch one task by id, including its checklist subtasks, attached links, and child tasks (sub-issues). ' +
      'Null if not found.',
    schema: idInput,
    async handler({ db, userId }, args) {
      return tasksSvc.getTaskDetail(db, userId, idInput.parse(args).id)
    },
  },
  {
    name: 'create_task',
    description:
      'Create a task. Requires `title` and `projectId`: a project id (list_projects for ids; one that does ' +
      'not exist is rejected) or an explicit null for the Inbox. Optionally set notes, dueDate (YYYY-MM-DD), ' +
      'dueTime (HH:MM), priority (none|low|medium|high), tags (by name: each finds the tag in the task\'s ' +
      'project, then the projects above it, then universal, and a name nobody has becomes a new universal tag; ' +
      'or tagIds from list_tags), and reminders (relative minutesBefore or ' +
      'absolute ISO datetime; persisted only; delivery is a client concern). Know the week but not the day? ' +
      'Pass dueWeek (any day in that week; stored as its Monday) instead of dueDate, never a made-up date; a ' +
      'week-level task takes no dueTime. Pass `subtasks` (an array of ' +
      'strings) to create the checklist inline instead of one add_subtask call per item. Pass `parentId` (any ' +
      'task id; sub-tasks nest to any depth) to create it as a sub-task / child issue. It inherits that ' +
      "parent's project.",
    schema: tasksSvc.taskInput,
    async handler({ db, userId }, args) {
      return tasksSvc.createTask(db, userId, tasksSvc.taskInput.parse(args))
    },
  },
  {
    name: 'update_task',
    description:
      'Update a task by id. Only provided fields change. Pass addTags/removeTags (names) to change the tag set ' +
      'atomically, or tags (names) / tagIds to replace it wholesale; a name resolves as on create_task, but a tag ' +
      'the task already carries wins. Moving a task keeps its tags. `status` (open|in_progress|done|cancelled) + ' +
      '`cancelReason` move it through its lifecycle: handy for starting the task you are about to work on, ' +
      'or for cancelling a batch with per-task reasons via bulk_update_tasks. ' +
      '`blockedBy` replaces the whole set of tasks that must close first (the batch-friendly way to wire ' +
      'dependencies right after bulk_create_tasks), and `related` the whole set of related tasks (two-way, no ' +
      'rules; see add_related). A task has a day or a week, never both: setting dueWeek ' +
      'clears dueDate and dueTime, setting a dueDate clears dueWeek, and passing both (or a dueTime on a ' +
      'week-level task) is rejected.',
    schema: tasksSvc.taskUpdateInput,
    async handler({ db, userId }, args) {
      return tasksSvc.updateTask(db, userId, tasksSvc.taskUpdateInput.parse(args))
    },
  },
  {
    name: 'complete_task',
    description:
      'Close a task: status="done" (default) when it was finished, status="cancelled" (with an optional ' +
      '`reason`) when it was abandoned: cancelled tasks leave the open lists and the agenda without ' +
      'polluting the completed count. Pass completed=false (or status="open") to reopen, or ' +
      'status="in_progress" to mark it as what you are working on right now. If open checklist ' +
      'subtasks or open sub-tasks (at any depth) remain the response carries a warning; pass ' +
      'completeSubtasks=true and/or completeChildren=true to cascade-complete them. Completing a sub-task ' +
      'never completes its parent.',
    schema: completeTaskInput,
    async handler({ db, userId }, args) {
      const { id, completed, status, reason, completeSubtasks, completeChildren } = completeTaskInput.parse(args)
      const target = status ?? (completed ? 'done' : 'open')
      // The cascades finish leftovers; they only make sense when *this* task is
      // being marked done, not cancelled or reopened.
      const closingAsDone = target === 'done'
      const subtasksCompleted =
        closingAsDone && completeSubtasks ? await tasksSvc.completeOpenSubtasks(db, userId, id) : 0
      const childrenCompleted =
        closingAsDone && completeChildren ? await tasksSvc.completeOpenChildren(db, userId, id) : 0
      const task = await tasksSvc.setStatus(db, userId, id, target, reason)
      const extra: Record<string, number> = {}
      if (completeSubtasks) extra.subtasksCompleted = subtasksCompleted
      if (completeChildren) extra.childrenCompleted = childrenCompleted
      const warnings: string[] = []
      if (closingAsDone && task.subtaskTotal - task.subtaskDone > 0) {
        warnings.push(
          `${task.subtaskTotal - task.subtaskDone} open subtask(s) remain. Pass completeSubtasks: true to cascade.`,
        )
      }
      // Counted over the whole sub-tree: a finished child can still have open
      // sub-tasks of its own.
      const openBelow =
        closingAsDone && task.childTotal > 0 ? await tasksSvc.countOpenDescendants(db, userId, id) : 0
      if (openBelow > 0) {
        warnings.push(`${openBelow} open sub-task(s) remain. Pass completeChildren: true to cascade.`)
      }
      if (warnings.length) return { ...task, ...extra, warning: warnings.join(' ') }
      return Object.keys(extra).length ? { ...task, ...extra } : task
    },
  },
  {
    name: 'delete_task',
    description:
      'Permanently delete a task (and its checklist subtasks, tags + links). By default its direct child ' +
      'tasks go back to top-level, each keeping its own sub-tasks; pass deleteChildren=true to cascade-delete ' +
      'the whole sub-tree, at any depth.',
    schema: deleteTaskInput,
    async handler({ db, userId }, args) {
      const { id, deleteChildren } = deleteTaskInput.parse(args)
      return tasksSvc.deleteTask(db, userId, id, { deleteChildren })
    },
  },
  {
    name: 'set_parent',
    description:
      'Attach a task as a sub-task (child issue) of another task, re-parent it, or detach it back to ' +
      'top-level. Its own sub-tasks come with it. Pass parentId = any task id to attach/move (sub-tasks nest ' +
      'to any depth), or null to detach. A task cannot go under itself or its own sub-tree (no cycles). The ' +
      "task and everything under it take the new parent's project.",
    schema: tasksSvc.setParentInput,
    async handler({ db, userId }, args) {
      return tasksSvc.setParent(db, userId, tasksSvc.setParentInput.parse(args))
    },
  },
  {
    name: 'add_dependency',
    description:
      'Record that one task is blocked by another: `taskId` cannot start until `blockedById` closes. This is ' +
      'sequencing, not hierarchy: unlike sub-tasks it crosses projects (e.g. ' +
      '"Decide the name" blocks "Build the site", "Build the IG", "Design the logo"). Idempotent; self-links ' +
      'and cycles are rejected. A blocker that is done *or* cancelled stops blocking. To wire several at once, ' +
      'pass `blockedBy` to update_task / bulk_update_tasks instead.',
    schema: tasksSvc.dependencyInput,
    async handler({ db, userId }, args) {
      return tasksSvc.addDependency(db, userId, tasksSvc.dependencyInput.parse(args))
    },
  },
  {
    name: 'remove_dependency',
    description:
      'Drop a "blocked by" edge between two tasks (no-op if it is not there). Returns the now-unblocked task.',
    schema: tasksSvc.dependencyInput,
    async handler({ db, userId }, args) {
      return tasksSvc.removeDependency(db, userId, tasksSvc.dependencyInput.parse(args))
    },
  },
  {
    name: 'add_related',
    description:
      'Record that two tasks belong together. Unlike add_dependency this carries no rules: nothing blocks, ' +
      'moves or completes. It is two-way, so each task lists the other in `related`, and it crosses projects ' +
      'and reaches closed tasks. Idempotent from either end; a task cannot be related to itself. To set a ' +
      "task's whole related set at once, pass `related` to update_task / bulk_update_tasks instead. Returns the " +
      '`taskId` task.',
    schema: tasksSvc.relationInput,
    async handler({ db, userId }, args) {
      const input = tasksSvc.relationInput.parse(args)
      return taskOf(await tasksSvc.addRelation(db, userId, input), input.taskId)
    },
  },
  {
    name: 'remove_related',
    description:
      'Take the "related" link off two tasks, from either end (a no-op if they are not related). Returns the ' +
      '`taskId` task.',
    schema: tasksSvc.relationInput,
    async handler({ db, userId }, args) {
      const input = tasksSvc.relationInput.parse(args)
      return taskOf(await tasksSvc.removeRelation(db, userId, input), input.taskId)
    },
  },
  {
    name: 'bulk_create_tasks',
    description:
      'Create up to 100 tasks in one call (each item like create_task, `subtasks` included: a task and its ' +
      'checklist land in the same row). Bad rows (schema-invalid ones included) are reported by index in ' +
      '`errors` and skipped; the rest still land. Ideal for planning a day in one shot.',
    schema: tasksSvc.bulkCreateInput,
    async handler({ db, userId }, args) {
      return tasksSvc.bulkCreateTasks(db, userId, args)
    },
  },
  {
    name: 'bulk_update_tasks',
    description:
      'Apply up to 100 task patches in one call (each item like update_task, so addTags/removeTags work too). ' +
      'Bad rows (schema-invalid ones included) are reported by index in `errors` and skipped.',
    schema: tasksSvc.bulkUpdateInput,
    async handler({ db, userId }, args) {
      return tasksSvc.bulkUpdateTasks(db, userId, args)
    },
  },
  {
    name: 'bulk_complete_tasks',
    description:
      'Close up to 100 tasks by id in one call: status="done" (default), or status="cancelled" with an ' +
      'optional shared `reason` to abandon the whole batch without inflating the completed count. ' +
      'completed=false reopens them; status="open"|"in_progress" moves the whole batch there instead.',
    schema: tasksSvc.bulkCompleteInput,
    async handler({ db, userId }, args) {
      return tasksSvc.bulkCompleteTasks(db, userId, tasksSvc.bulkCompleteInput.parse(args))
    },
  },
  {
    name: 'bulk_delete_tasks',
    description:
      'Permanently delete up to 100 tasks by id in one call (each like delete_task: checklist subtasks, ' +
      'tags and links go with them). Direct sub-tasks go back to top-level (each keeping its own) unless ' +
      'deleteChildren=true, which deletes whole sub-trees. ' +
      'Ids that no longer exist are reported by index in `errors`; the rest still delete. For clearing out ' +
      "planned-but-abandoned work, prefer bulk_complete_tasks with status='cancelled', which keeps the record.",
    schema: tasksSvc.bulkDeleteInput,
    async handler({ db, userId }, args) {
      return tasksSvc.bulkDeleteTasks(db, userId, tasksSvc.bulkDeleteInput.parse(args))
    },
  },
  {
    name: 'bulk_move_tasks',
    description: 'Move up to 100 tasks to a project (or the Inbox with projectId=null) in one call.',
    schema: tasksSvc.bulkMoveInput,
    async handler({ db, userId }, args) {
      return tasksSvc.bulkMoveTasks(db, userId, tasksSvc.bulkMoveInput.parse(args))
    },
  },
  {
    name: 'reorder_tasks',
    description:
      'Set the manual order of tasks to the given id sequence. Manual rank breaks ties within the same ' +
      'due date + time (the agenda sort still puts open-first, then date, then time, first).',
    schema: reorderTasksInput,
    async handler({ db, userId }, args) {
      const { orderedIds } = reorderTasksInput.parse(args)
      await tasksSvc.reorderTasks(db, userId, orderedIds)
      return { ok: true, reordered: orderedIds.length }
    },
  },
  {
    name: 'reorder_projects',
    description:
      'Set the sidebar order of projects to the given id sequence. Sub-projects sort among their siblings by ' +
      'the same order. Returns the reordered list.',
    schema: reorderProjectsInput,
    async handler({ db, userId }, args) {
      const { orderedIds } = reorderProjectsInput.parse(args)
      return projectsSvc.reorderProjects(db, userId, orderedIds)
    },
  },
  {
    name: 'add_subtask',
    description: 'Add a checklist subtask to a task.',
    schema: tasksSvc.subtaskInput,
    async handler({ db, userId }, args) {
      return tasksSvc.addSubtask(db, userId, tasksSvc.subtaskInput.parse(args))
    },
  },
  {
    name: 'complete_subtask',
    description: 'Mark a subtask complete (or pass completed=false to reopen it).',
    schema: completeInput,
    async handler({ db, userId }, args) {
      const { id, completed } = completeInput.parse(args)
      return tasksSvc.setSubtaskCompleted(db, userId, id, completed)
    },
  },
  {
    name: 'add_task_link',
    description:
      'Attach an http(s) URL to a task (e.g. a GitHub PR, doc, or ticket). The page\'s Open Graph ' +
      'metadata (title, favicon, description) is fetched server-side for a preview; private or ' +
      'unreachable pages fall back to a URL-derived title (GitHub PRs/issues → "org/repo#123"). ' +
      'Re-attaching a URL already on the task is idempotent. A task can carry any number of links ' +
      '(get_task returns them).',
    schema: tasksSvc.taskLinkInput,
    async handler({ db, userId }, args) {
      return tasksSvc.addTaskLink(db, userId, tasksSvc.taskLinkInput.parse(args))
    },
  },
  {
    name: 'delete_task_link',
    description: 'Remove an attached link from its task (by link id, from get_task). The task is untouched.',
    schema: idInput,
    async handler({ db, userId }, args) {
      return tasksSvc.deleteTaskLink(db, userId, idInput.parse(args).id)
    },
  },
  {
    name: 'create_recurring',
    description:
      'Create a recurring-task rule: a task template (title, notes, dueTime, priority, projectId (required; ' +
      "null = Inbox) and tags, by name (resolved against the rule's project, as create_task does) or tagIds) plus " +
      'a schedule (frequency daily|weekly|monthly|yearly, every `interval` units, weekly `weekdays`, monthly ' +
      '`dayOfMonth` with month-end clamp, startDate, optional endDate/endCount). Occurrences are materialized ' +
      'as plain tasks by run_recurring and an hourly cron; completing one never touches the rule.',
    schema: recurringSvc.recurringInput,
    async handler({ db, userId }, args) {
      return recurringSvc.createRecurring(db, userId, recurringSvc.recurringInput.parse(args))
    },
  },
  {
    name: 'list_recurring',
    description: 'List your recurring-task rules with their schedule, nextDate (null = ended) and generatedCount.',
    schema: empty,
    async handler({ db, userId }) {
      return recurringSvc.listRecurring(db, userId)
    },
  },
  {
    name: 'update_recurring',
    description:
      'Update a recurring rule. Template fields change future occurrences only (existing tasks are untouched); ' +
      'passing `recurrence` replaces the schedule and restarts it from today. Pass paused=true/false to pause/resume.',
    schema: recurringSvc.recurringUpdateInput,
    async handler({ db, userId }, args) {
      const input = recurringSvc.recurringUpdateInput.parse(args)
      const today = todayInTimezone(await settingsSvc.getTimezone(db, userId))
      return recurringSvc.updateRecurring(db, userId, input, today)
    },
  },
  {
    name: 'delete_recurring',
    description: 'Delete a recurring rule. Already-materialized tasks survive as plain tasks.',
    schema: idInput,
    async handler({ db, userId }, args) {
      return recurringSvc.deleteRecurring(db, userId, idInput.parse(args).id)
    },
  },
  {
    name: 'run_recurring',
    description:
      'Materialize every due occurrence of your recurring rules up to `date` (defaults to today in the account ' +
      'timezone). Idempotent, so safe to call any time; the hourly cron does the same in the background. A rule ' +
      'that fails is skipped and listed in `failed` (rule ids); the rest still run, and the next run retries it. ' +
      'Returns { date, rulesRun, created[], failed[] }.',
    schema: runRecurringInput,
    async handler({ db, userId }, args) {
      const { date } = runRecurringInput.parse(args ?? {})
      const today = date ?? todayInTimezone(await settingsSvc.getTimezone(db, userId))
      return recurringSvc.runRecurring(db, userId, today)
    },
  },
  {
    name: 'list_tags',
    description:
      'List your tags, most used first. A tag is universal (projectId null, offered on every task) or belongs to ' +
      "a project (offered on that project's tasks and its sub-projects'); the same name can exist in several " +
      'scopes. Each carries id, name, color, projectId, projectName, count (tasks carrying it) and openCount ' +
      '(those still open).',
    schema: empty,
    async handler({ db, userId }) {
      return tagsSvc.listTagsWithCounts(db, userId)
    },
  },
  {
    name: 'create_tag',
    description:
      'Create a tag: a name (without the #), an optional color, and projectId for a project tag (offered on ' +
      'that project and its sub-projects) or null / omitted for a universal one. A name its scope already has ' +
      'is rejected. Tasks can also make universal tags on the fly by name (create_task / update_task).',
    schema: tagsSvc.tagInput,
    async handler({ db, userId }, args) {
      return tagsSvc.createTag(db, userId, tagsSvc.tagInput.parse(args))
    },
  },
  {
    name: 'update_tag',
    description:
      'Rename, recolor or move a tag by id: every task carrying it follows. `projectId` moves it to a project ' +
      '(null = universal); tasks keep it either way. A name the target scope already has is rejected (rename_tag ' +
      'merges instead).',
    schema: tagsSvc.tagUpdateInput,
    async handler({ db, userId }, args) {
      return tagsSvc.updateTag(db, userId, tagsSvc.tagUpdateInput.parse(args))
    },
  },
  {
    name: 'rename_tag',
    description:
      'Rename a tag by name (case-insensitive; fixes typos everywhere). If its scope already has a tag by the ' +
      'new name, the two merge: every task and rule carrying the old one carries that one instead, once. A ' +
      'name that is a tag in more than one scope is refused: rename it by id with update_tag. Returns ' +
      '{ id, tag, tasksAffected, merged? }.',
    schema: renameTagInput,
    async handler({ db, userId }, args) {
      const { from, to } = renameTagInput.parse(args)
      return tagsSvc.renameTag(db, userId, from, to)
    },
  },
  {
    name: 'delete_tag',
    description:
      'Delete a tag, by name (`tag`, case-insensitive) or `id`: it comes off every task and recurring rule, ' +
      'and the tasks themselves are untouched. A name that is a tag in more than one scope needs the id.',
    schema: deleteTagInput,
    async handler({ db, userId }, args) {
      const { tag, id } = deleteTagInput.parse(args)
      return id ? tagsSvc.deleteTag(db, userId, id) : tagsSvc.deleteTagByName(db, userId, tag!)
    },
  },
  {
    name: 'search_tasks',
    description:
      'Substring search over task titles, notes and tag names ("#inp" finds tasks tagged #input). Returns ' +
      'matching tasks (agenda-ordered).',
    schema: searchTasksInput,
    async handler({ db, userId }, args) {
      const { query, limit } = searchTasksInput.parse(args)
      return tasksSvc.listTasks(db, userId, { search: query, limit })
    },
  },
  {
    name: 'agenda',
    description:
      'The day view an assistant needs: everything in progress, plus overdue and due-today open tasks for ' +
      '`date` (YYYY-MM-DD). `inProgress[]` holds every task marked in_progress whatever its date, so it is ' +
      'the answer to "what am I working on"; a task that is also due today still appears in `today[]`. A task ' +
      'planned for a whole week (dueWeek) only shows up here once that week has ended, in `overdue[]`; ' +
      'list_tasks with dueWeek finds the ones planned for the current week. Cancelled ' +
      'tasks never appear. Tasks still waiting on an unclosed blocker are split out into `blocked[]` so ' +
      '`overdue[]` and `today[]` only hold work that can actually be started; pass includeBlocked=true to ' +
      'leave them in place instead. Defaults to today in the account timezone (set_timezone; UTC until set), ' +
      'or pass `timezone` to override per call. Returns ' +
      '{ date, timezone, inProgress[], overdue[], today[], blocked[] }.',
    schema: agendaInput,
    async handler({ db, userId }, args) {
      const { date, timezone, includeBlocked } = agendaInput.parse(args ?? {})
      const tz = await resolveTimezone(db, userId, timezone)
      const today = date ?? todayInTimezone(tz)
      // `completed: false` is what keeps cancelled tasks out; they are closed.
      const open = await tasksSvc.listTasks(db, userId, { completed: false })
      // Overdue: a day before today, or a whole week that has ended. The
      // current week's week-level tasks aren't here, though the app's Today
      // screen lists them under This week.
      const thisWeek = startOfWeek(today)
      const isOverdue = (t: Task) => (t.dueDate ? t.dueDate < today : !!t.dueWeek && t.dueWeek < thisWeek)
      const due = open.filter((t) => isOverdue(t) || t.dueDate === today)
      const actionable = includeBlocked ? due : due.filter((t) => !t.blocked)
      return {
        date: today,
        timezone: tz,
        // Every started task, whatever its date: "what am I working on right
        // now". Additive, a task due today is still listed in `today[]` too.
        inProgress: open.filter((t) => t.status === 'in_progress'),
        overdue: actionable.filter(isOverdue),
        today: actionable.filter((t) => t.dueDate === today),
        blocked: due.filter((t) => t.blocked),
      }
    },
  },
  {
    name: 'list_focus_sessions',
    description:
      'List Focus timer sessions (Pomodoro countdowns and stopwatch runs; breaks are left out), newest first, ' +
      'for a range of days in the account timezone: `from`/`to` are "YYYY-MM-DD", inclusive, and default to ' +
      'the last 7 days. `taskId` narrows to the sessions on that task (alone or with others) and `limit` caps ' +
      'the rows (default 100, max 500). Each session has `tasks` ([{ id, title }], the tasks it was on in the ' +
      'order picked, each titled as when it was picked; empty for none), `label` (the free text typed instead ' +
      'of a task, else ""), `mode` (timer|stopwatch), ' +
      '`status` (running|paused|completed = reached its end or the stopwatch was stopped|stopped = a countdown ' +
      'ended early), `plannedSeconds`, `startedAt`/`endedAt` (epoch ms), `focusedSeconds` (so far, for a live ' +
      'one; a countdown keeps running past its end until it is stopped, so this can be more than ' +
      '`plannedSeconds`) and `notes` (what the user wrote about it, including the Focus scratchpad, which a ' +
      'focus session takes into its notes when it is stopped or another focus session starts; starting a ' +
      'break leaves the pad for a later session). Returns { from, to, timezone, count, sessions[] }, ' +
      '`count` being every session in the range before `limit`.',
    schema: focusSvc.focusSessionsQuery,
    async handler({ db, userId }, args) {
      return focusSvc.queryFocusSessions(db, userId, focusSvc.focusSessionsQuery.parse(args ?? {}))
    },
  },
  {
    name: 'focus_stats',
    description:
      'Total Focus timer time over a range of days in the account timezone (`from`/`to` "YYYY-MM-DD", ' +
      'inclusive, default the last 7 days), split by `groupBy`: day (every day in the range, empty ones as 0, ' +
      'at most 366 days), task (most first; sessions on free text group by it) or project (the task\'s current ' +
      'project; "inbox" for Inbox tasks, "none" for sessions on no task). A session on several tasks counts in ' +
      'full for each of them, and once for each of their projects, so by task or project the groups can add ' +
      'up to more than totalSeconds. Breaks and Timer runs never count, and a live session counts its time so far. Returns ' +
      '{ from, to, timezone, groupBy, totalSeconds, sessions, groups[{ key, label, seconds, sessions }] }.',
    schema: focusSvc.focusStatsInput,
    async handler({ db, userId }, args) {
      return focusSvc.focusStats(db, userId, focusSvc.focusStatsInput.parse(args ?? {}))
    },
  },
  {
    name: 'get_focus',
    description:
      'The Focus session or break running right now, or { session: null }. A session is a Pomodoro countdown ' +
      '(mode "timer") or a stopwatch (mode "stopwatch", counting up until stopped). Besides the fields ' +
      'list_focus_sessions gives, it has `remainingSeconds` (null for a stopwatch), `overtimeSeconds` (a focus ' +
      'countdown keeps running past its end until it is stopped) and `endsAt` (epoch ms, null while paused).',
    schema: empty,
    async handler({ db, userId }) {
      return focusSvc.getLiveFocus(db, userId)
    },
  },
  {
    name: 'start_focus',
    description:
      'Start a Focus session now: a countdown (default 25 min) or a stopwatch, on tasks or on free text, or a ' +
      'break (default 5 min). Whatever was running ends first with its time so far, and a focus session that ' +
      'ends takes the scratchpad into its notes. A focus session brings the Todo pad over onto the scratchpad ' +
      'and moves its open tasks to in progress. Returns { session, ended[], tasks[], pads }.',
    schema: focusSvc.focusStartToolInput,
    async handler({ db, userId }, args) {
      return focusSvc.startFocusNow(db, userId, focusSvc.focusStartToolInput.parse(args ?? {}))
    },
  },
  {
    name: 'focus_action',
    description:
      'Pause, resume, stop or extend the running Focus session or break (or the one `id` names). stop ends it ' +
      'and keeps the record (a focus session takes the scratchpad into its notes); extend adds 5 minutes to a ' +
      'break. A command on a session that has ended changes nothing. Returns { session }.',
    schema: focusSvc.focusActionInput,
    async handler({ db, userId }, args) {
      return focusSvc.runFocusAction(db, userId, focusSvc.focusActionInput.parse(args))
    },
  },
  {
    name: 'update_focus_session',
    description:
      'Change a Focus session, break or Timer run: its notes, the tasks it was on or its label, or how long an ' +
      'ended one ran. Putting a live focus session on an open task starts that task. Ids come from ' +
      'list_focus_sessions, list_timer_runs or get_focus. Returns { session, tasks }.',
    schema: focusSvc.focusUpdateInput,
    async handler({ db, userId }, args) {
      const result = await focusSvc.updateFocusSession(db, userId, focusSvc.focusUpdateInput.parse(args))
      if (!result) throw new Error('Focus session not found')
      return result
    },
  },
  {
    name: 'delete_focus_session',
    description:
      'Delete a Focus session, break or Timer run for good, with its notes. It no longer counts in focus_stats ' +
      'or the history. Returns { id, deleted }.',
    schema: idInput,
    async handler({ db, userId }, args) {
      const { id } = idInput.parse(args)
      const result = await focusSvc.deleteFocusSession(db, userId, id)
      if (!result.deleted) throw new Error('Focus session not found')
      return result
    },
  },
  {
    name: 'get_timer',
    description:
      'The countdown Timer (the app\'s /timer, separate from Focus: one per account, the same on every ' +
      'device, never counted in focus stats), or { timer: null } when none is set. Returns { timer: { id, ' +
      'label, seconds (its whole length), status (running|paused|done = went off, waiting to be put away), ' +
      'secondsLeft, endsAt, doneAt } }.',
    schema: empty,
    async handler({ db, userId }) {
      return timerSvc.getTimerNow(db, userId)
    },
  },
  {
    name: 'start_timer',
    description:
      'Start the countdown Timer now for `minutes` and/or `seconds` (at most 23:59:59), with an optional ' +
      'label. A timer that already went off is put away first (saved to its history). One still running or ' +
      'paused is only replaced with replace: true. Unless a Focus session is live, the start brings the Todo ' +
      'pad over onto the scratchpad, as the app does. Phones get a push when it goes off. Returns { timer, ' +
      'saved } (saved = the run it put away, else null).',
    schema: timerSvc.timerStartInput,
    async handler({ db, userId }, args) {
      return timerSvc.startTimerNow(db, userId, timerSvc.timerStartInput.parse(args ?? {}))
    },
  },
  {
    name: 'timer_action',
    description:
      'Act on the countdown Timer: pause, resume, add_minute, done (put it away: kept in list_timer_runs with ' +
      'how long it ran, taking the scratchpad as its notes unless a Focus session is live; one still running ' +
      'finishes early) or cancel (dropped, no record). Returns { timer } (null once it is put away or ' +
      'cancelled), plus `saved` for done.',
    schema: timerSvc.timerActionInput,
    async handler({ db, userId }, args) {
      return timerSvc.runTimerAction(db, userId, timerSvc.timerActionInput.parse(args))
    },
  },
  {
    name: 'list_timer_runs',
    description:
      'The countdown Timer\'s history: every finished run, newest first, for a range of days in the account ' +
      'timezone (`from`/`to` "YYYY-MM-DD", inclusive, default the last 7 days; `limit` default 100, max 500). ' +
      'Each run has `label`, `seconds` (what it was set for), `ran` (how long it ran), `finishedEarly`, ' +
      '`startedAt`/`endedAt` (epoch ms) and `notes` (the scratchpad it took). A cancelled timer leaves no run. ' +
      'Returns { from, to, timezone, count, totalSeconds, runs[] }, `count` and `totalSeconds` covering every ' +
      'run in the range before `limit`.',
    schema: focusSvc.timerRunsQuery,
    async handler({ db, userId }, args) {
      return focusSvc.queryTimerRuns(db, userId, focusSvc.timerRunsQuery.parse(args ?? {}))
    },
  },
  {
    name: 'get_scratchpad',
    description:
      'Read the Focus scratchpad: one free-form Markdown note the user jots in during a focus session or Timer ' +
      'run (same checkbox syntax as the Todo pad). A focus session that ends, or a Timer run put away, takes ' +
      'its text into its notes and empties it. Returns { text, updatedAt } (epoch ms, null if never saved).',
    schema: empty,
    async handler({ db, userId }) {
      return scratchpadSvc.getScratchpad(db, userId)
    },
  },
  {
    name: 'update_scratchpad',
    description:
      'Change the Focus scratchpad (see get_scratchpad). Pass `append` to add lines at the end, or `text` to ' +
      'replace the whole pad ("" empties it). At most 20,000 characters. A Focus or Timer screen left open ' +
      'picks the change up when it next comes to the front, unless it holds an unsaved edit of its own, which ' +
      'then wins. Returns { text, updatedAt }.',
    schema: scratchpadSvc.padUpdateInput,
    async handler({ db, userId }, args) {
      return scratchpadSvc.updateScratchpad(db, userId, scratchpadSvc.padUpdateInput.parse(args ?? {}))
    },
  },
  {
    name: 'get_todo_pad',
    description:
      "Read the Focus timer's Todo pad: one free-form Markdown note where the user lines up their next focus " +
      'session, usually a `## heading` per project over checkboxes (`- [ ]` open, `- [/]` in progress, ' +
      '`- [x]` done, `- [-]` cancelled; indent two spaces for a sub-item). Stopping a session leaves it alone; the next focus ' +
      'session to start moves its text onto the scratchpad (below whatever is there) and empties it, so it ' +
      'is often empty right after a start. Returns { text, updatedAt } (epoch ms, null if never saved).',
    schema: empty,
    async handler({ db, userId }) {
      return scratchpadSvc.getTodoPad(db, userId)
    },
  },
  {
    name: 'update_todo_pad',
    description:
      'Change the Focus Todo pad (see get_todo_pad). Pass `append` to add lines at the end, the usual way to ' +
      'add items (e.g. "- [ ] Reply to Budi"), or `text` to replace the whole pad: to tick, reword or remove ' +
      'items, read it with get_todo_pad first and send it all back changed ("" empties it). At most 20,000 ' +
      'characters. A Focus screen left open picks the change up when it next comes to the front, unless it ' +
      'holds an edit of its own that has yet to save, which then wins. Returns { text, updatedAt }.',
    schema: scratchpadSvc.todoPadUpdateInput,
    async handler({ db, userId }, args) {
      return scratchpadSvc.updateTodoPad(db, userId, scratchpadSvc.todoPadUpdateInput.parse(args ?? {}))
    },
  },
  {
    name: 'list_notebooks',
    description:
      "List the user's notebooks: free-form notes kept apart from the tasks, as many as they like, each a title " +
      'and one page of markdown. The last changed come first. Returns [{ id, title, preview, createdAt, updatedAt }] ' +
      '(preview is the first line of the page; title "" means untitled). Read one with get_notebook.',
    schema: z.strictObject({}),
    async handler({ db, userId }) {
      return notebookSvc.listNotebooks(db, userId)
    },
  },
  {
    name: 'get_notebook',
    description:
      'Read a notebook (see list_notebooks). Markdown, exactly as typed ("- [ ]" lines are notes, not tasks). ' +
      'Returns { id, title, text, createdAt, updatedAt } (epoch ms).',
    schema: notebookSvc.notebookIdInput,
    async handler({ db, userId }, args) {
      return notebookSvc.getNotebook(db, userId, notebookSvc.notebookIdInput.parse(args ?? {}))
    },
  },
  {
    name: 'create_notebook',
    description:
      'Start a new notebook, with a title and, if you like, what its page starts with (markdown, at most 20,000 ' +
      'characters). Make one only when asked. Returns { id, title, text, createdAt, updatedAt }.',
    schema: notebookSvc.notebookCreateInput.omit({ id: true }),
    async handler({ db, userId }, args) {
      return notebookSvc.createNotebook(db, userId, notebookSvc.notebookCreateInput.omit({ id: true }).parse(args ?? {}))
    },
  },
  {
    name: 'update_notebook',
    description:
      'Change a notebook (see get_notebook). Pass `title` to rename it, and/or at most one of: `edits`, to change ' +
      'parts of the page (each `find` copied exactly from it, there once: read it first); `append`, to add lines ' +
      'at the end; or `text`, to replace the whole page ("" empties it). Use `edits` to tidy or rewrite what the ' +
      'user pointed at and leave the rest as they typed it. The page stays notes: make tasks from it only when ' +
      'asked. At most 20,000 characters. A notebook open in the app shows the change. Returns ' +
      '{ id, title, text, createdAt, updatedAt }.',
    schema: notebookSvc.notebookUpdateInput,
    async handler({ db, userId }, args) {
      return notebookSvc.updateNotebook(db, userId, notebookSvc.notebookUpdateInput.parse(args ?? {}))
    },
  },
  {
    name: 'delete_notebook',
    description: 'Delete a notebook and its page for good. Returns { deleted }.',
    schema: notebookSvc.notebookIdInput,
    async handler({ db, userId }, args) {
      return notebookSvc.deleteNotebook(db, userId, notebookSvc.notebookIdInput.parse(args ?? {}))
    },
  },
  {
    name: 'list_mindmaps',
    description:
      "List the user's mindmaps: idea maps kept apart from the tasks, each a title (the idea in the centre) and " +
      'the ideas branching off it. The last changed come first. Returns [{ id, title, preview, nodeCount, ' +
      'createdAt, updatedAt }] (preview is the first-level ideas in a line; title "" means untitled). Read one ' +
      'with get_mindmap.',
    schema: z.strictObject({}),
    async handler({ db, userId }) {
      return mindmapSvc.listMindmaps(db, userId)
    },
  },
  {
    name: 'get_mindmap',
    description:
      'Read a mindmap (see list_mindmaps). Returns { id, title, nodes, createdAt, updatedAt }: `nodes` is the ' +
      'first level of ideas, each { id, text, children, collapsed? } with its own ideas under `children`. Use ' +
      'the ids with update_mindmap.',
    schema: mindmapSvc.mindmapIdInput,
    async handler({ db, userId }, args) {
      return mindmapSvc.getMindmap(db, userId, mindmapSvc.mindmapIdInput.parse(args ?? {}))
    },
  },
  {
    name: 'create_mindmap',
    description:
      'Start a new mindmap, with a title and, if you like, its ideas as an indented list (`outline`: one idea ' +
      'per line, two spaces per level). Make one only when asked. At most 500 ideas, 16 levels deep. Returns ' +
      '{ id, title, nodes, createdAt, updatedAt }.',
    schema: mindmapSvc.mindmapCreateInput.omit({ id: true }),
    async handler({ db, userId }, args) {
      return mindmapSvc.createMindmap(db, userId, mindmapSvc.mindmapCreateInput.omit({ id: true }).parse(args ?? {}))
    },
  },
  {
    name: 'update_mindmap',
    description:
      'Change a mindmap (see get_mindmap). Pass `title` to rename its centre idea, and/or change ideas by id: ' +
      '`edit` rewrites their text, `add` puts new ones under a parent ("root" or left out is the centre; ' +
      '`outline` adds several, nested), `move` puts ideas under another parent, `remove` takes ideas off with ' +
      'everything under them. They apply in that order. Or pass `outline` alone to replace every idea. Ideas ' +
      'stay notes: make tasks from them only when asked. A map open in the app shows the change. Returns ' +
      '{ id, title, nodes, createdAt, updatedAt }.',
    schema: mindmapSvc.mindmapUpdateInput,
    async handler({ db, userId }, args) {
      return mindmapSvc.updateMindmap(db, userId, mindmapSvc.mindmapUpdateInput.parse(args ?? {}))
    },
  },
  {
    name: 'delete_mindmap',
    description: 'Delete a mindmap and all its ideas for good. Returns { deleted }.',
    schema: mindmapSvc.mindmapIdInput,
    async handler({ db, userId }, args) {
      return mindmapSvc.deleteMindmap(db, userId, mindmapSvc.mindmapIdInput.parse(args ?? {}))
    },
  },
  {
    name: 'query',
    description:
      'Run a read-only SQL SELECT against your own task data for ad-hoc analytics the other tools do not cover. ' +
      'Exactly one SELECT; auth tables are off-limits. Every user-scoped table already holds only your rows ' +
      '(:uid is still bound to your user id). Name tables without a schema: the words main and temp are refused anywhere in the SQL.',
    schema: querySchema,
    async handler({ d1, userId }, args) {
      const { sql: raw } = querySchema.parse(args)
      const { text, binds } = bindUid(scopeQuery(sanitizeSelect(raw)), userId)
      const stmt = d1.prepare(text).bind(...binds)
      const { results } = await stmt.all()
      const rows = (results ?? []) as unknown[]
      const truncated = rows.length > MAX_QUERY_ROWS
      return {
        rowCount: truncated ? MAX_QUERY_ROWS : rows.length,
        ...(truncated ? { truncated: true } : {}),
        rows: truncated ? rows.slice(0, MAX_QUERY_ROWS) : rows,
      }
    },
  },
]

export const TOOLS_BY_NAME: Map<string, ToolDef> = new Map(TOOLS.map((t) => [t.name, t]))
