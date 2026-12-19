import type { DueBucket } from './date'
import type { Priority, TaskStatus } from './types'

// The lifecycle, in the order it runs. Shared by the Zod schemas on the server
// and anything that needs to enumerate a status.
export const TASK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const satisfies readonly TaskStatus[]

// The closed half of the lifecycle. `completed` mirrors this on every row, and
// every "still open" check (blockers, counts, reminders) is its negation.
export function isClosedStatus(status: TaskStatus): boolean {
  return status === 'done' || status === 'cancelled'
}

// Priority metadata. `token` is a CSS color expression for the dot/flag (null =
// no color). `rank` orders tasks high→low.
export const PRIORITY_META: Record<
  Priority,
  { label: string; short: string; token: string | null; rank: number }
> = {
  high: { label: 'High priority', short: 'High', token: 'var(--prio-high)', rank: 3 },
  medium: { label: 'Medium priority', short: 'Medium', token: 'var(--prio-medium)', rank: 2 },
  low: { label: 'Low priority', short: 'Low', token: 'var(--prio-low)', rank: 1 },
  none: { label: 'No priority', short: 'Priority', token: null, rank: 0 },
}

// The editor's date chip color per due bucket (Today amber, Tomorrow violet,
// ...). List headers don't use it: a dot there only shows a project, tag or
// priority's own color.
export const BUCKET_TONE: Record<DueBucket, string> = {
  overdue: 'var(--prio-high)',
  today: 'var(--dot-today)',
  tomorrow: 'var(--dot-tomorrow)',
  week: 'var(--dot-later)',
  nextWeek: 'var(--dot-next-week)',
  later: 'var(--dot-none)',
  none: 'var(--dot-none)',
}

// Order shown in the priority picker.
export const PRIORITY_OPTIONS: Priority[] = ['none', 'low', 'medium', 'high']

// Project accent palette. Keys are stored in the DB (presentation-agnostic);
// values are oklch colors applied via inline style so we don't ship a class per
// color. `soft` is the translucent chip background.
export const PROJECT_COLORS: Record<string, { dot: string; soft: string }> = {
  amber: { dot: 'oklch(72% 0.15 66)', soft: 'oklch(72% 0.15 66 / 0.14)' },
  orange: { dot: 'oklch(68% 0.17 45)', soft: 'oklch(68% 0.17 45 / 0.14)' },
  rose: { dot: 'oklch(64% 0.2 12)', soft: 'oklch(64% 0.2 12 / 0.14)' },
  violet: { dot: 'oklch(60% 0.2 300)', soft: 'oklch(60% 0.2 300 / 0.14)' },
  blue: { dot: 'oklch(62% 0.15 250)', soft: 'oklch(62% 0.15 250 / 0.14)' },
  cyan: { dot: 'oklch(68% 0.12 210)', soft: 'oklch(68% 0.12 210 / 0.14)' },
  emerald: { dot: 'oklch(64% 0.14 156)', soft: 'oklch(64% 0.14 156 / 0.14)' },
  lime: { dot: 'oklch(72% 0.16 130)', soft: 'oklch(72% 0.16 130 / 0.14)' },
  slate: { dot: 'oklch(60% 0.02 260)', soft: 'oklch(60% 0.02 260 / 0.14)' },
}

export const PROJECT_COLOR_KEYS = Object.keys(PROJECT_COLORS)

export function projectColor(key: string) {
  return PROJECT_COLORS[key] ?? PROJECT_COLORS.slate
}

// Left inset (px) for a sub-project `depth` levels down in a list or picker.
// Levels past the fourth line up with it, so a deep name keeps its room on a
// phone.
export function projectIndent(depth: number, step: number): number {
  return Math.min(depth, 4) * step
}

// How many levels of sub-tasks a nested task list indents. Deeper rows line up
// with the last of them and name their parent instead, so a title keeps its
// room on a phone.
export const MAX_TASK_INDENT = 3

// What a phone counts as desktop: wide, and tall enough for it. A rotated phone
// is wide but short, and keeps the phone's layout. The `md:` variant in app.css
// asks the same question.
export const DESKTOP_QUERY = '(min-width: 768px) and (min-height: 500px)'

// How far back the app holds Focus sessions.
export const FOCUS_WINDOW_DAYS = 60

// How long the fields can get. The server refuses more, so a field stops there
// first, or says so.
export const TITLE_MAX = 300
export const NOTES_MAX = 10_000
export const PROJECT_NAME_MAX = 80
export const CANCEL_REASON_MAX = 500
// The most checklist items, or links, one task can hold.
export const TASK_LIST_MAX = 200

// The longest the Focus scratchpad can get. The server refuses more, and the
// field stops taking text there first.
export const SCRATCHPAD_MAX = 20_000

// The longest a notebook's page can get.
export const NOTEBOOK_PAGE_MAX = 20_000

// The longest a notebook's title can get.
export const NOTEBOOK_TITLE_MAX = 200

// A mindmap's limits: its title (the centre idea), one idea's text, how many
// ideas it holds and how deep they go. Shared by the service's checks and the
// canvas, which stops adding at the cap rather than fail a save.
export const MINDMAP_TITLE_MAX = 200
export const MINDMAP_TEXT_MAX = 500
export const MINDMAP_NODES_MAX = 500
export const MINDMAP_DEPTH_MAX = 16

// The longest a Focus session's notes can be edited to: what's written about
// it, plus the whole scratchpad it takes in when it ends.
export const FOCUS_NOTES_MAX = 10_000 + SCRATCHPAD_MAX

// The production origin: canonical links, Open Graph URLs and the sitemap on
// the public landing page. Kept in step with BETTER_AUTH_URL in cloudflare.config.ts.
export const SITE_URL = 'https://todo.zakiego.com'
