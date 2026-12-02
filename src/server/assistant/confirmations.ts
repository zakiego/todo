// A call that waits for the user to say yes in the chat panel: a delete, a link
// the server would fetch, or any change while the chat asks before every one. Before asking, the names it
// would touch are looked up, so the question reads "Delete “Buy milk”" instead
// of an id, and the chip can still name it once it's gone.
import { and, eq, sql } from 'drizzle-orm'
import { focusSessions, mindmaps, projects, recurringRules, tags, tasks } from '@/db/schema'
import { focusName } from '@/lib/focus'
import { mindmapName } from '@/lib/mindmap-tree'
import { normalizeUrl } from '@/lib/links'
import type { ToolCtx } from '../mcp/tools'
import { inIds } from '../services/tasks'
import { askLabel, plural, quoted } from './labels'
import { isExternalTool } from './tools'

export interface ConfirmLabels {
  /** The question, as a chip: "Delete “Buy milk”". */
  ask: string
  /**
   * Once it ran: "Deleted “Buy milk”". Only a delete knows it up front; any
   * other change is named from its result.
   */
  done?: string
  /** When the user said no: "Kept “Buy milk”". */
  declined: string
  /** Everything it would delete, by name, for a bulk delete. */
  items?: string[]
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const labels = (verb: [ask: string, done: string], what: string, extra = ''): ConfirmLabels => ({
  ask: `${verb[0]} ${what}${extra}`,
  done: `${verb[1]} ${what}${extra}`,
  declined: `Kept ${what}`,
})

const DELETE: [string, string] = ['Delete', 'Deleted']

export async function confirmLabels(ctx: ToolCtx, name: string, input: unknown): Promise<ConfirmLabels> {
  const { db, userId } = ctx
  const i = obj(input)
  switch (name) {
    case 'delete_task': {
      const [row] = await db
        .select({ title: tasks.title })
        .from(tasks)
        .where(and(eq(tasks.id, String(i.id)), eq(tasks.userId, userId)))
        .limit(1)
      return labels(DELETE, row ? quoted(row.title) : 'a task', i.deleteChildren ? ' and its sub-tasks' : '')
    }
    case 'bulk_delete_tasks': {
      const wanted = ids(i.ids)
      const items = await taskTitles(ctx, wanted)
      const what = items.length === 1 ? quoted(items[0]) : plural(wanted.length, 'task')
      return { ...labels(DELETE, what, i.deleteChildren ? ' and their sub-tasks' : ''), items }
    }
    case 'delete_project': {
      const [row] = await db
        .select({ name: projects.name })
        .from(projects)
        .where(and(eq(projects.id, String(i.id)), eq(projects.userId, userId)))
        .limit(1)
      const what = `project ${row ? quoted(row.name) : ''}`.trim()
      return { ...labels(DELETE, what), items: ['Its tasks move to the Inbox.'] }
    }
    case 'delete_tag': {
      const match = typeof i.id === 'string' ? eq(tags.id, i.id) : sql`lower(${tags.name}) = lower(${String(i.tag ?? '')})`
      const [row] = await db
        .select({ name: tags.name })
        .from(tags)
        .where(and(eq(tags.userId, userId), match))
        .limit(1)
      const tag = row?.name ?? (typeof i.tag === 'string' ? i.tag : '')
      return labels(DELETE, tag ? `tag ${quoted(tag)}` : 'a tag')
    }
    case 'delete_recurring': {
      const [row] = await db
        .select({ title: recurringRules.title })
        .from(recurringRules)
        .where(and(eq(recurringRules.id, String(i.id)), eq(recurringRules.userId, userId)))
        .limit(1)
      const what = row ? quoted(row.title) : 'a task'
      return { ask: `Stop repeating ${what}`, done: `Stopped repeating ${what}`, declined: `Kept ${what} repeating` }
    }
    case 'delete_focus_session': {
      const [row] = await db
        .select({ kind: focusSessions.kind, label: focusSessions.label, tasks: focusSessions.tasks })
        .from(focusSessions)
        .where(and(eq(focusSessions.id, String(i.id)), eq(focusSessions.userId, userId)))
        .limit(1)
      const kind = row?.kind === 'timer' ? 'timer run' : row?.kind === 'break' ? 'break' : 'focus session'
      const name = row ? focusName(row) : ''
      return labels(DELETE, `${kind}${name ? ` ${quoted(name)}` : ''}`)
    }
    case 'delete_mindmap': {
      const [row] = await db
        .select({ title: mindmaps.title })
        .from(mindmaps)
        .where(and(eq(mindmaps.id, String(i.id)), eq(mindmaps.userId, userId)))
        .limit(1)
      return labels(DELETE, row ? `mindmap ${quoted(mindmapName(row.title))}` : 'a mindmap')
    }
    case 'add_task_link': {
      // The whole URL is shown: it's what the server will fetch, and anything
      // tucked into it goes out with that request.
      const [title] = typeof i.taskId === 'string' ? await taskTitles(ctx, [i.taskId]) : []
      const what = `a link to ${title ? quoted(title) : 'a task'}`
      const url = typeof i.url === 'string' ? (normalizeUrl(i.url) ?? i.url) : null
      return { ask: `Attach ${what}`, declined: `Didn't attach ${what}`, ...(url ? { items: [url] } : {}) }
    }
    default:
      if (isExternalTool(name)) return externalLabels(name, i)
      return changeLabels(ctx, name, i)
  }
}

// What a call to another MCP server would send, so a yes isn't given blind.
const SENT_PREVIEW_MAX = 300

function externalLabels(name: string, i: Obj): ConfirmLabels {
  const ask = askLabel(name, i)
  const sent = JSON.stringify(i)
  const items = sent === '{}' ? [] : [sent.length > SENT_PREVIEW_MAX ? `${sent.slice(0, SENT_PREVIEW_MAX - 1)}…` : sent]
  return {
    ask,
    declined: `Didn't ${ask.charAt(0).toLowerCase()}${ask.slice(1)}`,
    ...(items.length ? { items } : {}),
  }
}

// Tools that change one task, named by its id.
const ONE_TASK = new Set(['update_task', 'complete_task', 'set_parent'])

async function taskTitles(ctx: ToolCtx, wanted: string[]): Promise<string[]> {
  if (!wanted.length) return []
  const rows = await ctx.db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.userId, ctx.userId), inIds(tasks.id, wanted)))
  const byId = new Map(rows.map((r) => [r.id, r.title]))
  return wanted.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
}

/**
 * Any other change, asked about while the chat asks before every change:
 * "Add “Buy milk”", or "Update “Call Bayu”" with the task looked up by its id.
 * Its done label comes from the result once it runs.
 */
async function changeLabels(ctx: ToolCtx, name: string, i: Obj): Promise<ConfirmLabels> {
  let ask = askLabel(name, i)
  if (ONE_TASK.has(name) && typeof i.id === 'string') {
    const [title] = await taskTitles(ctx, [i.id])
    if (title) ask = ask.replace('a task', quoted(title))
  }
  const rows = Array.isArray(i.tasks) ? i.tasks.map(obj) : []
  const items =
    name === 'bulk_create_tasks'
      ? rows.flatMap((t) => (typeof t.title === 'string' ? [t.title] : []))
      : name === 'bulk_update_tasks'
        ? await taskTitles(ctx, rows.flatMap((t) => (typeof t.id === 'string' ? [t.id] : [])))
        : name.startsWith('bulk_')
          ? await taskTitles(ctx, ids(i.ids))
          : []
  return {
    ask,
    declined: `Didn't ${ask.charAt(0).toLowerCase()}${ask.slice(1)}`,
    ...(items.length ? { items } : {}),
  }
}
