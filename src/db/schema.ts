// Drizzle schema for Cloudflare D1 (SQLite). App data is scoped by `user_id`;
// the auth + OAuth tables are managed by Better Auth.
import { sql } from 'drizzle-orm'
import { sqliteTable, text, real, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { FocusTask } from '../lib/types'
import type { ChatMessageMeta, ChatStoredBlock } from '../lib/chat'

// ---- Better Auth core tables ----
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
})

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }),
  updatedAt: integer('updated_at', { mode: 'timestamp' }),
})

// ---- App tables (user-scoped) ----

// A list/project. Tasks with no project live in the Inbox (projectId = null).
export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    // Parent project for sub-projects (Work › Clients › Acme). null = top level.
    // Plain text (no DB FK, like tasks.parent_id): the service layer checks the
    // parent exists and rejects cycles. Nesting depth is unlimited.
    parentId: text('parent_id'),
    name: text('name').notNull(),
    // Palette key ('amber' | 'violet' | 'emerald' | 'blue' | 'rose' | 'slate' …)
    // resolved to a token in the UI; keeps the DB presentation-agnostic.
    color: text('color').notNull().default('slate'),
    // "" (text initial), "emoji:🎯", or "lucide:target".
    icon: text('icon').notNull().default(''),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    position: real('position').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    // Bumped by every write to a field the changes feed (/api/v1/changes) shows:
    // name, archived, parent. A reorder only moves `position` and leaves it.
    // The 0 default only fills rows that existed before the column did; a
    // migration copies created_at into them.
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`0`),
  },
  (t) => [
    index('projects_user_idx').on(t.userId),
    index('projects_updated_idx').on(t.updatedAt, t.id),
  ],
)

// A task. `dueDate` is the calendar day (YYYY-MM-DD); `dueTime` the optional
// wall-clock time (HH:MM), stored as entered with no timezone conversion, this
// is what lets rows sit under Today / Tomorrow / a calendar cell and sort by time.
// `dueWeek` plans a task for a whole week instead (its Monday, YYYY-MM-DD). At
// most one of dueDate and dueWeek is set; the services layer keeps it that way.
export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    projectId: text('project_id'),
    // Parent task id for Linear-style sub-tasks (child issues), which nest to any
    // depth. null = top-level. Plain text (no DB FK, like project_id): integrity
    // is enforced in the service layer, which also blocks cycles.
    parentId: text('parent_id'),
    title: text('title').notNull(),
    notes: text('notes').notNull().default(''),
    dueDate: text('due_date'),
    dueTime: text('due_time'),
    dueWeek: text('due_week'),
    // 'none' | 'low' | 'medium' | 'high'
    priority: text('priority').notNull().default('none'),
    // JSON array of reminders ({type:'relative',minutesBefore} | {type:'absolute',at}).
    // Stored as data only, delivery is a client concern.
    reminders: text('reminders').notNull().default('[]'),
    // Lifecycle: 'open' | 'in_progress' | 'done' | 'cancelled'. in_progress is
    // still open, just started. The enum lives in Zod (TASK_STATUSES), so adding
    // a value needs no migration. This is the source of truth for *why* a task is
    // closed: done means finished, cancelled means abandoned, and the two must not
    // blur (completion stats would lie).
    status: text('status').notNull().default('open'),
    // `completed` mirrors `isClosedStatus(status)` (done or cancelled) and stays
    // for the "is it closed?" question every list/count/sort already asks. The
    // services layer writes both together (setStatus), never one without the other.
    completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
    // Set when status flips to 'cancelled'; cleared on reopen. `cancelReason` is
    // the optional "why" (null when cancelled without one).
    cancelledAt: integer('cancelled_at', { mode: 'timestamp' }),
    cancelReason: text('cancel_reason'),
    // Fractional rank for cheap drag-reordering (insert between neighbours).
    position: real('position').notNull().default(0),
    // Set when this task was materialized from a recurring rule.
    recurringId: text('recurring_id'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('tasks_user_idx').on(t.userId),
    index('tasks_user_due_idx').on(t.userId, t.dueDate),
    index('tasks_user_project_idx').on(t.userId, t.projectId),
    index('tasks_user_parent_idx').on(t.userId, t.parentId),
    index('tasks_user_status_idx').on(t.userId, t.status),
    index('tasks_recurring_idx').on(t.recurringId),
    index('tasks_updated_idx').on(t.updatedAt, t.id),
  ],
)

// A tombstone per hard-deleted task or project, written in the same batch as
// the delete, so the changes feed (/api/v1/changes) can report the delete with
// `deleted: true`. `id` is the deleted row's own id (ids are unique across
// tables). Nothing reads it besides the feed.
export const deletedRecords = sqliteTable(
  'deleted_records',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    // 'task' | 'project'
    kind: text('kind').notNull(),
    deletedAt: integer('deleted_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('deleted_records_deleted_idx').on(t.deletedAt, t.id)],
)

// A recurring-task rule: a task template (title/notes/time/priority/project/tags)
// plus a schedule. `run_recurring` / the hourly cron materialize occurrences as
// plain tasks (linked via tasks.recurring_id) and advance `next_date`; a null
// next_date means the rule is exhausted (endDate/endCount reached).
export const recurringRules = sqliteTable(
  'recurring_rules',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    projectId: text('project_id'),
    title: text('title').notNull(),
    notes: text('notes').notNull().default(''),
    dueTime: text('due_time'),
    priority: text('priority').notNull().default('none'),
    // JSON string[] of tag ids, handed to every occurrence.
    tagIds: text('tag_ids').notNull().default('[]'),
    // 'daily' | 'weekly' | 'monthly' | 'yearly', every `interval` units.
    frequency: text('frequency').notNull(),
    interval: integer('interval').notNull().default(1),
    weekdays: text('weekdays'), // JSON number[] (0=Sun…6=Sat), weekly only
    dayOfMonth: integer('day_of_month'), // monthly only; clamped to month length
    startDate: text('start_date').notNull(),
    endDate: text('end_date'),
    endCount: integer('end_count'), // stop after N occurrences
    nextDate: text('next_date'), // next occurrence to materialize; null = exhausted
    generatedCount: integer('generated_count').notNull().default(0),
    paused: integer('paused', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('recurring_user_idx').on(t.userId),
    index('recurring_next_idx').on(t.nextDate),
  ],
)

// "Blocked by" edges between tasks: `task_id` can't start until `blocked_by_id`
// is closed. This is sequencing, not hierarchy: orthogonal to `parent_id`, and
// unlike sub-tasks it spans projects. Cycles are rejected in the service layer
// (the DB has no FKs here, matching the rest of the app).
export const taskDependencies = sqliteTable(
  'task_dependencies',
  {
    taskId: text('task_id').notNull(),
    blockedById: text('blocked_by_id').notNull(),
    userId: text('user_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('task_deps_task_idx').on(t.taskId),
    index('task_deps_blocker_idx').on(t.blockedById),
    uniqueIndex('task_deps_pair_idx').on(t.taskId, t.blockedById),
  ],
)

// "Related" links: two tasks that belong together, with no rule attached.
// Nothing blocks, moves, completes or cascades, and the link crosses projects.
// It's two-way, so a pair is one row with the smaller id in `task_id` (pairOf
// in the tasks service), and the unique index then covers both directions. No
// FK, like the rest of the app: deleting either task drops the row in the
// service layer.
export const taskRelations = sqliteTable(
  'task_relations',
  {
    taskId: text('task_id').notNull(),
    relatedId: text('related_id').notNull(),
    userId: text('user_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('task_relations_pair_idx').on(t.taskId, t.relatedId),
    index('task_relations_related_idx').on(t.relatedId),
  ],
)

// A tag, Linear-label style: a name and a color, universal (project_id null) or
// belonging to one project, which offers it in its sub-projects too. The scope
// only decides where a tag is offered: any task can carry any tag. Names are
// unique per scope, case-insensitively as SQLite's lower() sees it, so the same
// name can live in two projects. SQLite never counts two nulls as equal, which
// is why universal tags get a unique index of their own. project_id is plain
// text (no DB FK), like parent_id: deleting a project moves its tags up a level
// in the service layer.
export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    projectId: text('project_id'),
    name: text('name').notNull(),
    // A palette key, like projects.color.
    color: text('color').notNull().default('slate'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('tags_scope_name_idx').on(t.userId, t.projectId, sql`lower(${t.name})`),
    uniqueIndex('tags_universal_name_idx')
      .on(t.userId, sql`lower(${t.name})`)
      .where(sql`project_id is null`),
  ],
)

// Which tags a task carries: a clean join for tag filters and the read-only MCP
// `query` analytics tool. `userId` is denormalised for scoping.
export const taskTags = sqliteTable(
  'task_tags',
  {
    taskId: text('task_id').notNull(),
    userId: text('user_id').notNull(),
    // The default stays: dropping it would make drizzle rebuild the table.
    tagId: text('tag_id').notNull().default(''),
  },
  (t) => [
    uniqueIndex('task_tags_pair_idx').on(t.taskId, t.tagId),
    index('task_tags_user_tag_id_idx').on(t.userId, t.tagId),
  ],
)

// Checklist items under a task (the "1/2" progress in the design).
export const subtasks = sqliteTable(
  'subtasks',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    userId: text('user_id').notNull(),
    title: text('title').notNull(),
    completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
    position: real('position').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('subtasks_task_idx').on(t.taskId)],
)

// Links attached to a task (PRs, docs, tickets, Linear-style attachments).
// `title`/`faviconUrl`/… are the page's Open Graph metadata, resolved server-side
// at attach time; unreachable pages get a title derived from the URL instead.
export const taskLinks = sqliteTable(
  'task_links',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    userId: text('user_id').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    siteName: text('site_name'),
    imageUrl: text('image_url'),
    faviconUrl: text('favicon_url'),
    position: real('position').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('task_links_task_idx').on(t.taskId)],
)

// Per-user preferences. `timezone` is an IANA name (e.g. "Asia/Makassar") used to
// resolve "today" server-side (agenda default date, recurrence generation).
export const userPrefs = sqliteTable('user_prefs', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  timezone: text('timezone').notNull().default('UTC'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

// A browser (or an installed home-screen app) that has agreed to receive
// reminders. One row per push subscription; a subscription that the push
// service reports as gone is deleted on the next send.
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    // The subscription's public key and auth secret, base64url as the browser
    // hands them over; the payload is encrypted to them (RFC 8291).
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastSentAt: integer('last_sent_at', { mode: 'timestamp' }),
  },
  (t) => [index('push_subs_user_idx').on(t.userId)],
)

// Which reminders have already gone out. The cron runs every minute and looks a
// few minutes back, so without this a hiccup would send the same reminder twice.
export const reminderSends = sqliteTable(
  'reminder_sends',
  {
    taskId: text('task_id').notNull(),
    userId: text('user_id').notNull(),
    /** The moment this reminder was for. */
    fireAt: integer('fire_at', { mode: 'timestamp' }).notNull(),
    sentAt: integer('sent_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('reminder_sends_pair_idx').on(t.taskId, t.fireAt),
    index('reminder_sends_sent_idx').on(t.sentAt),
  ],
)

// One run of the Focus timer: a Pomodoro countdown (`mode` 'timer') or a
// stopwatch, for focus or for a break. Breaks are rows only so the cron can say
// "Break's over"; every list, stat and MCP tool reads kind 'focus', and the next
// start deletes the old break rows.
//
// The lifecycle (src/lib/focus.ts, shared with the client): running ⇄ paused,
// then completed (the countdown reached its end, or the stopwatch was stopped)
// or stopped (a countdown ended early). A focus countdown never ends by
// itself: past its end it runs on as overtime until it's stopped, so its
// `focused_seconds` can pass `planned_seconds`. `paused_seconds` sums the
// pauses that are over. `ends_at` is set while a countdown runs toward an end
// nobody has acted on yet: the per-minute cron closes a break there, and only
// says "Time's up" for a focus countdown (unless a page on screen rang for it
// first). `focused_seconds` is settled when the
// session ends. `tasks` is the JSON list of the tasks it's for, [{ id, title }]
// in the order picked: plain ids like the rest of the app, each with the title
// it had when picked, so history survives a task's deletion. `label` is the few
// words typed instead of a task (or the break's name), never both.
export const focusSessions = sqliteTable(
  'focus_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    tasks: text('tasks', { mode: 'json' }).$type<FocusTask[]>().notNull().default([]),
    label: text('label').notNull().default(''),
    // 'focus' | 'break' | 'timer' (an ended Timer run, there for its notes)
    kind: text('kind').notNull().default('focus'),
    // 'timer' | 'stopwatch'
    mode: text('mode').notNull().default('timer'),
    // 'running' | 'paused' | 'completed' | 'stopped'
    status: text('status').notNull().default('running'),
    // The countdown's length; null for a stopwatch.
    plannedSeconds: integer('planned_seconds'),
    startedAt: integer('started_at', { mode: 'timestamp' }).notNull(),
    pausedAt: integer('paused_at', { mode: 'timestamp' }),
    pausedSeconds: integer('paused_seconds').notNull().default(0),
    endsAt: integer('ends_at', { mode: 'timestamp' }),
    endedAt: integer('ended_at', { mode: 'timestamp' }),
    focusedSeconds: integer('focused_seconds').notNull().default(0),
    notes: text('notes').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('focus_user_started_idx').on(t.userId, t.startedAt),
    index('focus_ends_idx').on(t.endsAt),
    // One live session per user: starting another ends the old one first.
    uniqueIndex('focus_one_live_idx')
      .on(t.userId)
      .where(sql`status in ('running', 'paused')`),
  ],
)

// The Focus screen's scratchpad: one free-form note per account, for whatever
// comes to mind mid-session, so it's out of your head without leaving the
// timer. The row is made on the first save, and every save replaces the whole
// text (src/lib/scratchpad.ts).
export const scratchpads = sqliteTable('scratchpads', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  text: text('text').notNull().default(''),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

// The scratchpad's Todo pad: one free-form note per account, for what the next
// focus session is for. A stop leaves it alone; the next focus session to start
// brings its text over onto the scratchpad and empties it
// (src/server/services/focus.ts). Made on the first save, like the scratchpad.
export const todoPads = sqliteTable('todo_pads', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  text: text('text').notNull().default(''),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

// The Notebook: the user's notebooks, each one free-form page of notes with a
// title, apart from the tasks. A save replaces the whole text and the last one
// wins; each device keeps its own copy meanwhile (src/lib/notebook.ts). An
// emptied notebook keeps its row: only deleting it removes it.
export const notebooks = sqliteTable(
  'notebooks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    text: text('text').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('notebooks_user_idx').on(t.userId, t.updatedAt)],
)

// Mindmaps: as many as the user likes, each a title (the idea in the centre)
// and the ideas branching off it, kept as one JSON tree in `nodes`
// (src/lib/mindmap-tree.ts). Like a notebook's page, a save replaces the whole
// map and the last one wins; each device keeps its own copy meanwhile
// (src/lib/mindmap.ts). Apart from the tasks: nothing on a map is a to-do.
export const mindmaps = sqliteTable(
  'mindmaps',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    nodes: text('nodes').notNull().default('[]'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('mindmaps_user_idx').on(t.userId, t.updatedAt)],
)

// The countdown Timer, one per account, so every device shows the same one: the
// whole TimerState (src/lib/timer.ts) as JSON. A device keeps its own copy to run
// offline and sends each tap here, and a tap made on an out-of-date copy is turned
// down (src/server/services/timers.ts). No row means no timer.
export const timers = sqliteTable('timers', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  state: text('state').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
})

// When a countdown Timer ends, for the per-minute cron to push to a locked phone.
// A row here is only its end, written along with the timer's state: moved by a
// resume or +1 min, deleted by a pause, a cancel or the page that rang for it,
// and taken by the cron otherwise.
export const timerAlerts = sqliteTable(
  'timer_alerts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default(''),
    seconds: integer('seconds').notNull(),
    endsAt: integer('ends_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('timer_alerts_ends_idx').on(t.endsAt)],
)

// ---- Assistant chat ----
// Conversations with the in-app assistant (src/server/assistant). A thread's
// messages are the exact messages sent to and received from Claude, in order
// (`seq` from 0), so a conversation goes back to the model unchanged: a reply's
// thinking blocks only stay valid on the history that produced them. `meta`
// holds what the chat panel shows for each tool call (its label and status),
// worked out once when the call ran. Only one request writes a thread at a
// time: `turn` is its id, and `turn_at` when it last said it's still going (a
// lease, so a Worker that died mid-reply frees the thread). `stop_request` is
// the id of the reply the user tapped Stop on: the request writing it checks
// for it while it streams, since a closed connection doesn't always reach the
// Worker.
export const chatThreads = sqliteTable(
  'chat_threads',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    turn: text('turn'),
    turnAt: integer('turn_at', { mode: 'timestamp' }),
    stopRequest: text('stop_request'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('chat_threads_user_updated_idx').on(t.userId, t.updatedAt)],
)

export const chatMessages = sqliteTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id')
      .notNull()
      .references(() => chatThreads.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    seq: integer('seq').notNull(),
    // 'user' | 'assistant' | 'system'
    role: text('role').notNull(),
    content: text('content', { mode: 'json' }).$type<ChatStoredBlock[]>().notNull(),
    meta: text('meta', { mode: 'json' }).$type<ChatMessageMeta>(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [uniqueIndex('chat_messages_thread_seq_idx').on(t.threadId, t.seq)],
)

// ---- MCP personal tokens ----
// Bearer tokens (todo_live_…) for mcporter / Claude Code, minted out-of-band
// (scripts/mcp-token.mjs). Every MCP request is scoped to the token's user.
// `token` holds the SHA-256 hex of the bearer token (rows from before hashing
// hold the token itself until `--hash-existing` runs).
export const mcpTokens = sqliteTable(
  'mcp_tokens',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
    revoked: integer('revoked', { mode: 'boolean' }).notNull().default(false),
    // 'full' (MCP and every REST endpoint) or 'changes:read' (only the read-only
    // changes feed, /api/v1/changes). See TOKEN_SCOPES in src/server/mcp/tokens.ts.
    scope: text('scope').notNull().default('full'),
  },
  (t) => [index('mcp_tokens_token_idx').on(t.token)],
)

// ---- Other MCP servers the assistant may use ----
// Remote MCP servers (Streamable HTTP) the user added in Settings. Their tools
// go to the assistant beside Todo's own, named `<slug>__<tool>`
// (src/server/services/mcp-servers.ts). `token` is the bearer token sealed with
// BETTER_AUTH_SECRET (src/server/secret-box.ts), since it has to be sent back
// out. `tools` is the server's tool list as last fetched, so a chat turn never
// waits on every server to list its tools.
export const mcpServers = sqliteTable(
  'mcp_servers',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    url: text('url').notNull(),
    token: text('token'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    tools: text('tools', { mode: 'json' }).$type<McpRemoteTool[]>().notNull().default(sql`'[]'`),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [uniqueIndex('mcp_servers_user_slug_idx').on(t.userId, t.slug)],
)

/** One tool from another MCP server, as last listed. */
export interface McpRemoteTool {
  /** The server's own name for it. */
  name: string
  /** What the assistant calls it: `<slug>__<name>`, cut to the gateway's 64 characters. */
  exposed: string
  description: string
  inputSchema: Record<string, unknown>
}

// ---- OAuth 2.1 provider (`@better-auth/mcp`, built on `@better-auth/oauth-provider`) ----
// Lets MCP clients (e.g. the claude.ai connector) sign in with OAuth. Property
// names must match the oauth-provider and jwt plugin schemas; SQL columns are
// snake_case. Nullable where Better Auth may omit a value. Better Auth writes
// list and object fields (`string[]`, `json`) as JSON text itself, so those
// are plain text columns here, not Drizzle's json mode, which would encode
// them twice.
export const oauthClient = sqliteTable(
  'oauth_client',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: integer('disabled', { mode: 'boolean' }).default(false),
    skipConsent: integer('skip_consent', { mode: 'boolean' }),
    enableEndSession: integer('enable_end_session', { mode: 'boolean' }),
    subjectType: text('subject_type'),
    scopes: text('scopes'),
    clientCredentialsScopes: text('client_credentials_scopes'),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp' }),
    updatedAt: integer('updated_at', { mode: 'timestamp' }),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts'),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris'),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: integer('backchannel_logout_session_required', { mode: 'boolean' }),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types'),
    responseTypes: text('response_types'),
    requirePKCE: integer('require_pkce', { mode: 'boolean' }),
    dpopBoundAccessTokens: integer('dpop_bound_access_tokens', { mode: 'boolean' }).default(false),
    referenceId: text('reference_id'),
    metadata: text('metadata'),
  },
  (t) => [index('oauth_client_user_id_idx').on(t.userId)],
)

// A protected resource tokens can be bound to. The MCP endpoint is the only
// one; the plugin adds its row on start-up.
export const oauthResource = sqliteTable('oauth_resource', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes'),
  customClaims: text('custom_claims'),
  dpopBoundAccessTokensRequired: integer('dpop_bound_access_tokens_required', { mode: 'boolean' }).default(false),
  disabled: integer('disabled', { mode: 'boolean' }).default(false),
  createdAt: integer('created_at', { mode: 'timestamp' }),
  updatedAt: integer('updated_at', { mode: 'timestamp' }),
  policyVersion: integer('policy_version').default(1),
  metadata: text('metadata'),
})

export const oauthClientResource = sqliteTable(
  'oauth_client_resource',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: 'cascade' }),
    metadata: text('metadata'),
    createdAt: integer('created_at', { mode: 'timestamp' }),
  },
  (t) => [
    index('oauth_client_resource_client_id_idx').on(t.clientId),
    index('oauth_client_resource_resource_id_idx').on(t.resourceId),
    uniqueIndex('oauth_client_resource_client_resource_idx').on(t.clientId, t.resourceId),
  ],
)

export const oauthRefreshToken = sqliteTable(
  'oauth_refresh_token',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources'),
    requestedUserInfoClaims: text('requested_user_info_claims'),
    expiresAt: integer('expires_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }),
    revoked: integer('revoked', { mode: 'timestamp' }),
    rotatedAt: integer('rotated_at', { mode: 'timestamp' }),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: integer('rotation_replay_expires_at', { mode: 'timestamp' }),
    authTime: integer('auth_time', { mode: 'timestamp' }),
    confirmation: text('confirmation'),
    scopes: text('scopes').notNull(),
  },
  (t) => [
    index('oauth_refresh_token_client_id_idx').on(t.clientId),
    index('oauth_refresh_token_session_id_idx').on(t.sessionId),
    index('oauth_refresh_token_user_id_idx').on(t.userId),
    index('oauth_refresh_token_authorization_code_id_idx').on(t.authorizationCodeId),
  ],
)

// Opaque access tokens only. The MCP endpoint's tokens are JWTs and aren't stored.
export const oauthAccessToken = sqliteTable(
  'oauth_access_token',
  {
    id: text('id').primaryKey(),
    token: text('token').unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources'),
    requestedUserInfoClaims: text('requested_user_info_claims'),
    refreshId: text('refresh_id').references(() => oauthRefreshToken.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }),
    revoked: integer('revoked', { mode: 'timestamp' }),
    confirmation: text('confirmation'),
    scopes: text('scopes').notNull(),
  },
  (t) => [
    index('oauth_access_token_client_id_idx').on(t.clientId),
    index('oauth_access_token_session_id_idx').on(t.sessionId),
    index('oauth_access_token_user_id_idx').on(t.userId),
    index('oauth_access_token_authorization_code_id_idx').on(t.authorizationCodeId),
    index('oauth_access_token_refresh_id_idx').on(t.refreshId),
  ],
)

export const oauthConsent = sqliteTable(
  'oauth_consent',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources'),
    requestedUserInfoClaims: text('requested_user_info_claims'),
    scopes: text('scopes').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }),
    updatedAt: integer('updated_at', { mode: 'timestamp' }),
  },
  (t) => [
    index('oauth_consent_client_id_idx').on(t.clientId),
    index('oauth_consent_user_id_idx').on(t.userId),
  ],
)

// Single-use client assertions (private_key_jwt), kept until they expire.
export const oauthClientAssertion = sqliteTable('oauth_client_assertion', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
})

// The key pair the `jwt` plugin signs OAuth access tokens with. The private
// key is encrypted with BETTER_AUTH_SECRET.
export const jwks = sqliteTable('jwks', {
  id: text('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }),
  alg: text('alg'),
  crv: text('crv'),
})

export type ProjectRow = typeof projects.$inferSelect
export type TaskRow = typeof tasks.$inferSelect
export type RecurringRuleRow = typeof recurringRules.$inferSelect
export type TagRow = typeof tags.$inferSelect
export type TaskTagRow = typeof taskTags.$inferSelect
export type TaskDependencyRow = typeof taskDependencies.$inferSelect
export type TaskRelationRow = typeof taskRelations.$inferSelect
export type SubtaskRow = typeof subtasks.$inferSelect
export type TaskLinkRow = typeof taskLinks.$inferSelect
export type McpTokenRow = typeof mcpTokens.$inferSelect
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect
export type FocusSessionRow = typeof focusSessions.$inferSelect
export type TimerRow = typeof timers.$inferSelect
export type TimerAlertRow = typeof timerAlerts.$inferSelect
export type ChatThreadRow = typeof chatThreads.$inferSelect
export type ChatMessageRow = typeof chatMessages.$inferSelect
export type McpServerRow = typeof mcpServers.$inferSelect
