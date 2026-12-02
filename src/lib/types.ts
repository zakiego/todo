// Shared view types returned by the services layer (used by server functions,
// Query hooks, and MCP tools). Timestamps are epoch-ms numbers so they serialize
// cleanly over server functions / JSON-RPC; dates/times stay as strings.

export type Priority = 'none' | 'low' | 'medium' | 'high'

/**
 * Task lifecycle. `open` and `in_progress` are both actionable (in_progress is
 * the one you're working on right now); `done` and `cancelled` are both closed
 * but mean opposite things: a cancelled task was abandoned, not finished, and
 * must never be counted as an achievement.
 */
export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled'

/**
 * A reminder on a task, either relative to the due date/time or an absolute
 * moment (ISO 8601, offset allowed). Persistence only: delivery is a client
 * concern.
 */
export type Reminder =
  | { type: 'relative'; minutesBefore: number }
  | { type: 'absolute'; at: string }

export interface Subtask {
  id: string
  title: string
  completed: boolean
  position: number
}

/**
 * A link attached to a task. `title` is the page's resolved Open Graph title,
 * or a URL-derived fallback (e.g. "org/repo#123") when the page couldn't be
 * fetched; the other metadata fields are null when unavailable.
 */
export interface TaskLink {
  id: string
  url: string
  title: string
  description: string | null
  siteName: string | null
  imageUrl: string | null
  faviconUrl: string | null
  position: number
  createdAt: number
}

/**
 * Slim link shape carried on every task in list views, just enough to render
 * the compact favicon preview on a row. `get_task` / the editor use the full
 * {@link TaskLink} instead.
 */
export type TaskLinkPreview = Pick<TaskLink, 'id' | 'url' | 'title' | 'faviconUrl'>

export interface Task {
  id: string
  projectId: string | null
  /** Parent task id for Linear-style sub-tasks, or null for a top-level task. */
  parentId: string | null
  title: string
  notes: string
  /** Calendar day, "YYYY-MM-DD", or null (someday, or planned for a week). */
  dueDate: string | null
  /** Wall-clock time, "HH:MM", or null. */
  dueTime: string | null
  /**
   * The week it's planned for when the day isn't known yet: that week's Monday,
   * "YYYY-MM-DD", or null. Never set together with `dueDate`, and never has a time.
   */
  dueWeek: string | null
  priority: Priority
  status: TaskStatus
  /** True when the task is closed, i.e. `status` is done *or* cancelled. */
  completed: boolean
  /** When it was finished. Null unless `status === 'done'`. */
  completedAt: number | null
  /** When it was abandoned. Null unless `status === 'cancelled'`. */
  cancelledAt: number | null
  /** Optional "why" recorded at cancel time. */
  cancelReason: string | null
  position: number
  createdAt: number
  updatedAt: number
  /** Ids of the tags it carries, in the order they were added. */
  tagIds: string[]
  /** Reminders (persisted as data; delivery is up to the client). */
  reminders: Reminder[]
  /** Id of the recurring rule that materialized this task, or null. */
  recurringId: string | null
  /** Checklist subtask counts (the lightweight "1/2" progress). */
  subtaskTotal: number
  subtaskDone: number
  /** Child-task (sub-task) counts, the Linear-style sub-issue progress. */
  childTotal: number
  childDone: number
  /** Count of attached links, powers the row indicator. */
  linkCount: number
  /** Attached links (slim preview shape), powers the row's favicon cluster. */
  links: TaskLinkPreview[]
  /** Ids of the tasks that must close before this one can start. */
  blockedBy: string[]
  /** Ids of the tasks waiting on this one. */
  blocks: string[]
  /** True while at least one task in {@link blockedBy} is still open. */
  blocked: boolean
  /** How many of {@link blockedBy} are still open, when some have closed. Worked out on the client. */
  openBlockers?: number
  /**
   * Ids of the tasks it's related to. The link is two-way, so each of them
   * lists this one too, and it carries no rules: nothing blocks or moves.
   */
  related: string[]
}

/**
 * A tag, Linear-label style. A universal one (projectId null) is offered on
 * every task; a project's is offered on that project's tasks and on its
 * sub-projects'. Any task can carry any tag all the same.
 */
export interface Tag {
  id: string
  projectId: string | null
  name: string
  /** A palette key, like a project's color. */
  color: string
  createdAt: number
}

export interface Project {
  id: string
  /** Parent project id for a sub-project, or null for a top-level project. */
  parentId: string | null
  name: string
  color: string
  icon: string
  archived: boolean
  position: number
  /**
   * Count of this project's own open tasks (sub-projects' tasks not included).
   * The web sidebar counts from the live task list instead.
   */
  activeCount: number
}

/**
 * What a Focus session is for: work, or the break after it. A `timer` row is a
 * Timer run that took the scratchpad, kept for History and never counted.
 */
export type FocusKind = 'focus' | 'break' | 'timer'

/** A countdown (a Pomodoro, or a break) or a stopwatch that counts up. */
export type FocusMode = 'timer' | 'stopwatch'

/**
 * running ⇄ paused while it's live, then `completed` (the countdown reached its
 * end, or the stopwatch was stopped) or `stopped` (a countdown ended early).
 */
export type FocusStatus = 'running' | 'paused' | 'completed' | 'stopped'

/** A task a Focus session is for: its id, and its title when it was picked. */
export interface FocusTask {
  id: string
  title: string
}

/**
 * One run of the Focus timer. Instants are epoch-ms in whole seconds; the timer
 * math that reads them lives in src/lib/focus.ts.
 */
export interface FocusSession {
  id: string
  /**
   * The tasks it's for, in the order picked; empty for none. Not live links: a
   * task may be gone since, which is why each keeps its title.
   */
  tasks: FocusTask[]
  /** The words typed instead of a task, or the break's name. Empty on tasks. */
  label: string
  kind: FocusKind
  mode: FocusMode
  status: FocusStatus
  /** A countdown's length; null for a stopwatch. */
  plannedSeconds: number | null
  startedAt: number
  /** When the current pause began; null unless paused. */
  pausedAt: number | null
  /** Seconds spent in pauses that are over. */
  pausedSeconds: number
  /** When it ended; null while it's live. */
  endedAt: number | null
  /** Focused seconds, settled when it ends. While it's live, read focusedSecondsAt(). */
  focusedSeconds: number
  notes: string
}
