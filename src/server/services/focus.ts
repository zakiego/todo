// Focus sessions service: the shared layer under the Focus server functions,
// the per-minute cron and the MCP tools. Every function but the cron's is
// scoped to a userId.
//
// The timer math is src/lib/focus.ts, run here exactly as the client runs it
// optimistically, so a pause or a stop settles the same way on both sides and
// the server's echo equals the row the client already shows. Each tap is one
// write: a start ends the old live session and starts its tasks in the same
// batch, and a command is read, reduced and written back.
//
// A focus session takes the scratchpad with it when it ends, by a stop or by
// another focus session's start: the pad's text goes into its notes and the
// pad empties for the next one, in that same write. Starting a break leaves
// the pad as it is, so it's still there to read through the break. A focus
// session's start also brings the Todo pad over onto the scratchpad, so the
// list made for the next session is there as it starts.
import { and, desc, eq, exists, gte, inArray, lt, lte, ne, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { focusSessions, projects, pushSubscriptions, scratchpads, tasks, timers, todoPads } from '@/db/schema'
import type { FocusSessionRow, TimerRow } from '@/db/schema'
import { FOCUS_NOTES_MAX, SCRATCHPAD_MAX } from '@/lib/constants'
import { addDays, diffDays, todayInTimezone } from '@/lib/date'
import { appPath } from '@/lib/app-paths'
import {
  FOCUS_COMMANDS,
  MAX_COUNTDOWN_SECONDS,
  MAX_FOCUS_TASKS,
  addScratchpadNotes,
  addTodoPad,
  applyCommand,
  endsAt,
  focusName,
  focusedSecondsAt,
  formatDuration,
  isLive,
  isOnTask,
  overtimeSecondsAt,
  pickFocusTasks,
  remainingSecondsAt,
  wholeSecond,
} from '@/lib/focus'
import { newId } from '@/lib/id'
import { zonedToUtc } from '@/lib/reminders'
import { MAX_TIMER_LABEL, MAX_TIMER_SECONDS, sameTimer, type TimerState } from '@/lib/timer'
import type { FocusKind, FocusMode, FocusSession, FocusStatus, Task } from '@/lib/types'
import { pushToAll, type PushEnv, type PushPayload } from './push'
import { getScratchpad, getTodoPad } from './scratchpad'
import { getTimezone } from './settings'
import { getTasks, inIds, startTaskIfOpen } from './tasks'
import { readTimer, timerAlertInput, timerOf, timerWrites } from './timers'

/** How far ahead of the server's clock a device's tap may claim to be. */
const CLOCK_SKEW_MS = 5 * 60_000
/** The most rows one list returns. */
export const MAX_FOCUS_ROWS = 2000
const LIVE: FocusStatus[] = ['running', 'paused']

const instant = z.number().int().nonnegative()
const taskIdList = z.array(z.string().min(1)).max(MAX_FOCUS_TASKS)
// For a focus session the request ends: the scratchpad as the device has it,
// when that's an edit it hasn't saved yet. Left out, the saved pad goes. A
// break's start ignores it.
const scratchpadEdit = z.string().max(SCRATCHPAD_MAX).optional()
// For a focus session's start: the Todo pad as the device has it, when that's
// an edit it hasn't saved yet. Left out, the saved Todo pad comes over. A
// break's start ignores it.
const todoPadEdit = z.string().max(SCRATCHPAD_MAX).optional()

export const focusStartInput = z.strictObject({
  // Made by the client, so the optimistic row keeps its key and a retried
  // start lands once.
  id: z.string().min(1).max(64),
  kind: z.enum(['focus', 'break']),
  mode: z.enum(['timer', 'stopwatch']),
  plannedSeconds: z.number().int().min(60).max(MAX_COUNTDOWN_SECONDS).nullable(),
  // The tasks, in the order picked. The label counts only when none of them
  // is found.
  taskIds: taskIdList,
  label: z.string().max(300),
  // The tap. Kept as sent (whole seconds), so a start sent offline, or a break
  // backdated to the focus it follows, keeps its real start.
  startedAt: instant,
  scratchpad: scratchpadEdit,
  todoPad: todoPadEdit,
})

export const focusCommandInput = z.strictObject({
  id: z.string(),
  type: z.enum(FOCUS_COMMANDS),
  at: instant,
  scratchpad: scratchpadEdit,
})

export const timerPadsInput = z.strictObject({
  // The timer being put away, which takes the scratchpad: one that went off, or
  // one finished early with Done, which also says how long it ran.
  ended: z
    .strictObject({
      id: z.string().min(1).max(64),
      label: z.string().max(MAX_TIMER_LABEL),
      seconds: z.number().int().positive().max(MAX_TIMER_SECONDS),
      doneAt: instant,
      ran: z.number().int().min(0).max(MAX_TIMER_SECONDS).optional(),
    })
    .optional(),
  // The timer starting, which brings the Todo pad over and becomes the account's.
  starts: timerAlertInput.optional(),
  scratchpad: scratchpadEdit,
  todoPad: todoPadEdit,
})

export const focusTimeUpInput = z.strictObject({
  id: z.string(),
  // The end it rang for: a session paused and resumed since has a later one,
  // which still gets its own.
  at: instant,
})

export const focusUpdateInput = z.strictObject({
  id: z.string().describe('The focus session, break or Timer run.'),
  notes: z.string().max(FOCUS_NOTES_MAX).optional().describe('Its notes, replacing what is there.'),
  // The tasks it's on, in order. A session is on tasks or on a label, never
  // both: tasks clear the label, and a label (or an empty list) clears the tasks.
  taskIds: taskIdList
    .optional()
    .describe('The tasks it was on, in order; replaces the label. [] clears them.'),
  label: z.string().max(300).optional().describe('Free text instead of a task; clears the tasks.'),
  // How long it ran, for a session that has ended: fixes a timer left running.
  focusedSeconds: z
    .number()
    .int()
    .min(0)
    .max(24 * 3600)
    .optional()
    .describe('How long it ran, in seconds, for one that has ended (fixes a timer left running).'),
})

export const focusListInput = z.strictObject({
  since: instant.optional(),
  until: instant.optional(),
  taskId: z.string().optional(),
  kind: z.enum(['focus', 'break']).optional(),
  // The app's window also takes the live session, however old it is.
  includeLive: z.boolean().optional(),
  limit: z.number().int().positive().max(MAX_FOCUS_ROWS).optional(),
})

export type FocusStartInput = z.infer<typeof focusStartInput>
export type FocusCommandInput = z.infer<typeof focusCommandInput>
export type TimerPadsInput = z.infer<typeof timerPadsInput>
export type FocusTimeUpInput = z.infer<typeof focusTimeUpInput>
export type FocusUpdateInput = z.infer<typeof focusUpdateInput>
export type FocusListInput = z.infer<typeof focusListInput>

export interface FocusStartResult {
  session: FocusSession
  /** The tasks it's on, after the start moved the open ones to in progress. */
  tasks: Task[]
  /** The session that was live before, now ended. */
  ended: FocusSession[]
  /** Ids of the break rows the start cleared away. */
  removed: string[]
  /**
   * For a focus session, both pads once the start is in, the Todo pad brought
   * over onto the scratchpad. Null for a break, which leaves them alone.
   */
  pads: FocusPads | null
}

export interface FocusPads {
  scratchpad: string
  todoPad: string
}

export interface FocusUpdateResult {
  session: FocusSession
  /** The tasks the change put a live session on, which it started. */
  tasks: Task[]
}

export function toFocusSession(row: FocusSessionRow): FocusSession {
  return {
    id: row.id,
    tasks: row.tasks,
    label: row.label,
    kind: row.kind as FocusKind,
    mode: row.mode as FocusMode,
    status: row.status as FocusStatus,
    plannedSeconds: row.plannedSeconds,
    startedAt: row.startedAt.getTime(),
    pausedAt: row.pausedAt ? row.pausedAt.getTime() : null,
    pausedSeconds: row.pausedSeconds,
    endedAt: row.endedAt ? row.endedAt.getTime() : null,
    focusedSeconds: row.focusedSeconds,
    notes: row.notes,
  }
}

// The columns a command moves, from the session the reducer returned. ends_at
// is ours: it follows from the rest, and the cron sweeps by it. A break closes
// there. A focus countdown only gets its "Time's up" there, so one whose end
// has passed gets none: that was said already, or the tap is from someone
// who's looking.
function clockColumns(s: FocusSession, now: number): Partial<FocusSessionRow> {
  const end = endsAt(s)
  const due = end !== null && (s.kind === 'break' || end > now) ? end : null
  return {
    status: s.status,
    plannedSeconds: s.plannedSeconds,
    pausedAt: s.pausedAt === null ? null : new Date(s.pausedAt),
    pausedSeconds: s.pausedSeconds,
    endsAt: due === null ? null : new Date(due),
    endedAt: s.endedAt === null ? null : new Date(s.endedAt),
    focusedSeconds: s.focusedSeconds,
    updatedAt: new Date(now),
  }
}

const mine = (userId: string, id: string) => and(eq(focusSessions.id, id), eq(focusSessions.userId, userId))

// Sessions that are on this task, among others or alone.
const onTask = (taskId: string) =>
  sql`exists (select 1 from json_each(${focusSessions.tasks}) where json_extract(json_each.value, '$.id') = ${taskId})`

// The titles of those of `ids` that are this user's tasks, by id: one read
// whatever the count.
async function taskTitles(db: DB, userId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const rows = await db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), inIds(tasks.id, ids)))
  return new Map(rows.map((t) => [t.id, t.title]))
}

// A tap time from a device, floored to its second and held to the server's
// clock plus a little skew, so a device set to next year can't start a
// session that ends then.
function tapTime(at: number, now: number): number {
  return wholeSecond(Math.min(at, now + CLOCK_SKEW_MS))
}

interface PadToTake {
  text: string
  /** The saved pad as it was read, when that's what the session takes. */
  read?: string
}

// What a focus session that's ending takes from the scratchpad: the device's
// unsaved edit if it sent one, or else the pad as saved.
function padToTake(saved: string, edit: string | undefined): PadToTake {
  return edit !== undefined ? { text: edit } : { text: saved, read: saved }
}

// Empties the pad once a session has taken its text into its notes, but only
// while `ending` still finds the session as it was read: if that write doesn't
// go through, neither does this one. It goes ahead of that write in the batch,
// so it sees the row unchanged. A device's edit goes over whatever the pad
// holds, as its save would have; the saved pad only empties if nothing was
// saved over it since it was read (another device's line stays for the next
// session).
function emptyPad(db: DB, userId: string, pad: PadToTake, ending: SQL | undefined, now: number) {
  return db
    .update(scratchpads)
    .set({ text: '', updatedAt: new Date(now) })
    .where(
      and(
        eq(scratchpads.userId, userId),
        pad.read === undefined ? undefined : eq(scratchpads.text, pad.read),
        exists(db.select({ id: focusSessions.id }).from(focusSessions).where(ending)),
      ),
    )
}

interface TodoPadToBring {
  /** The Todo pad for this start: the device's unsaved edit, or else the pad as saved. */
  text: string
  /** It's the device's edit, which the server has yet to save. */
  edit: boolean
  /** The scratchpad as the batch finds it, once a session this ends has taken it. */
  scratchpad: string
  /** The scratchpad was never saved, so it has no row yet. */
  noScratchpad: boolean
}

// A focus session's start brings what's on the Todo pad over onto the
// scratchpad, below whatever's left there, and empties the Todo pad. A device's
// unsaved edit to the Todo pad is saved first, as its own save would have been.
// After that, each write only goes through over the state the other expects,
// so the text is never lost or doubled: the scratchpad takes it while it's
// still as read and the Todo pad still holds it, and the Todo pad empties once
// the scratchpad has it. If another device saved over either in between, both
// stay as they are, and so do they when the two together won't fit on the
// scratchpad.
function bringTodoPad(db: DB, userId: string, todo: TodoPadToBring, now: number): BatchItem<'sqlite'>[] {
  const updatedAt = new Date(now)
  const writes: BatchItem<'sqlite'>[] = []
  if (todo.edit) {
    writes.push(
      db
        .insert(todoPads)
        .values({ userId, text: todo.text, updatedAt })
        .onConflictDoUpdate({ target: todoPads.userId, set: { text: todo.text, updatedAt } }),
    )
  }
  const after = addTodoPad(todo.scratchpad, todo.text)
  if (!todo.text.trim() || after.length > SCRATCHPAD_MAX) return writes
  if (todo.noScratchpad) {
    writes.push(db.insert(scratchpads).values({ userId, text: '', updatedAt }).onConflictDoNothing())
  }
  const todoPadHolds = and(eq(todoPads.userId, userId), eq(todoPads.text, todo.text))
  const scratchpadHolds = (text: string) => and(eq(scratchpads.userId, userId), eq(scratchpads.text, text))
  writes.push(
    db
      .update(scratchpads)
      .set({ text: after, updatedAt })
      .where(
        and(
          scratchpadHolds(todo.scratchpad),
          exists(db.select({ userId: todoPads.userId }).from(todoPads).where(todoPadHolds)),
        ),
      ),
    db
      .update(todoPads)
      .set({ text: '', updatedAt })
      .where(
        and(
          todoPadHolds,
          exists(db.select({ userId: scratchpads.userId }).from(scratchpads).where(scratchpadHolds(after))),
        ),
      ),
  )
  return writes
}

const textOf = (rows: unknown): string => (rows as { text: string }[])[0]?.text ?? ''

export async function listFocusSessions(
  db: DB,
  userId: string,
  input: FocusListInput = {},
): Promise<FocusSession[]> {
  const f = focusListInput.parse(input)
  const window: SQL[] = []
  if (f.since !== undefined) window.push(gte(focusSessions.startedAt, new Date(f.since)))
  if (f.until !== undefined) window.push(lt(focusSessions.startedAt, new Date(f.until)))
  const conds: (SQL | undefined)[] = [eq(focusSessions.userId, userId)]
  if (window.length) {
    const inWindow = and(...window)
    conds.push(f.includeLive ? or(inWindow, inArray(focusSessions.status, LIVE)) : inWindow)
  }
  if (f.taskId !== undefined) conds.push(onTask(f.taskId))
  if (f.kind !== undefined) conds.push(eq(focusSessions.kind, f.kind))
  const rows = await db
    .select()
    .from(focusSessions)
    .where(and(...conds))
    .orderBy(desc(focusSessions.startedAt))
    .limit(f.limit ?? MAX_FOCUS_ROWS)
  return rows.map(toFocusSession)
}

/**
 * Start a session. One batch ends the session that was live with its time so
 * far (one live session per user), and when both are focus sessions, the one
 * ending takes the scratchpad into its notes. A focus session brings the Todo
 * pad over onto the scratchpad; a break leaves both pads alone. The same batch
 * clears the old break rows, inserts this one and, for focus on tasks, starts
 * each that's still open. Sending the same id again returns what the first try
 * made.
 */
export async function startFocusSession(
  db: DB,
  userId: string,
  input: FocusStartInput,
  now: number = Date.now(),
): Promise<FocusStartResult> {
  const data = focusStartInput.parse(input)
  if (data.kind === 'break' && data.mode !== 'timer') throw new Error('A break is a countdown.')
  if (data.mode === 'timer' && data.plannedSeconds === null) throw new Error('A countdown needs plannedSeconds.')
  const startedAt = tapTime(data.startedAt, now)
  // A break is never on a task.
  const taskIds = data.kind === 'focus' ? data.taskIds : []
  const focus = data.kind === 'focus'
  const [rows, titles, scratchpad, todoPad] = await Promise.all([
    db
      .select()
      .from(focusSessions)
      .where(
        and(
          eq(focusSessions.userId, userId),
          or(
            eq(focusSessions.id, data.id),
            inArray(focusSessions.status, LIVE),
            eq(focusSessions.kind, 'break'),
          ),
        ),
      ),
    taskTitles(db, userId, taskIds),
    // A break leaves the pads as they are, the scratchpad to read through the
    // break.
    focus ? getScratchpad(db, userId) : null,
    focus ? getTodoPad(db, userId) : null,
  ])

  const already = rows.find((r) => r.id === data.id)
  if (already) {
    return {
      session: toFocusSession(already),
      tasks: await getTasks(db, userId, already.tasks.map((t) => t.id)),
      ended: [],
      removed: [],
      pads: scratchpad && todoPad && { scratchpad: scratchpad.text, todoPad: todoPad.text },
    }
  }
  const pad = scratchpad ? padToTake(scratchpad.text, data.scratchpad) : { text: '' }

  // A task that isn't this user's is left out; with none left, the typed
  // label stands instead.
  const picked = pickFocusTasks(taskIds, (id) => titles.get(id))

  // The focus session this ends takes the scratchpad, if this is focus too.
  const ended = rows
    .filter((r) => r.kind === 'focus' && isLive(r))
    .map((r) => {
      const s = applyCommand(toFocusSession(r), { type: 'end', at: startedAt })
      return { ...s, notes: addScratchpadNotes(s.notes, pad.text) }
    })
  const removed = rows.filter((r) => r.kind === 'break').map((r) => r.id)
  const session: FocusSession = {
    id: data.id,
    tasks: picked,
    label: picked.length ? '' : data.label.trim(),
    kind: data.kind,
    mode: data.mode,
    status: 'running',
    plannedSeconds: data.mode === 'timer' ? data.plannedSeconds : null,
    startedAt,
    pausedAt: null,
    pausedSeconds: 0,
    endedAt: null,
    focusedSeconds: 0,
    notes: '',
  }

  const writes: BatchItem<'sqlite'>[] = []
  const takesPad = ended.length > 0 && pad.text.trim() !== ''
  for (const s of ended) {
    const stillLive = and(mine(userId, s.id), inArray(focusSessions.status, LIVE))
    const set = clockColumns(s, now)
    if (takesPad) {
      writes.push(emptyPad(db, userId, pad, stillLive, now))
      set.notes = s.notes
    }
    writes.push(db.update(focusSessions).set(set).where(stillLive))
  }
  if (removed.length) {
    writes.push(
      db
        .delete(focusSessions)
        .where(
          and(eq(focusSessions.userId, userId), eq(focusSessions.kind, 'break'), ne(focusSessions.id, data.id)),
        ),
    )
  }
  if (scratchpad && todoPad) {
    const todo = {
      text: data.todoPad ?? todoPad.text,
      edit: data.todoPad !== undefined,
      scratchpad: takesPad ? '' : scratchpad.text,
      noScratchpad: scratchpad.updatedAt === null,
    }
    writes.push(...bringTodoPad(db, userId, todo, now))
  }
  const end = endsAt(session)
  writes.push(
    db
      .insert(focusSessions)
      .values({
        id: session.id,
        userId,
        tasks: session.tasks,
        label: session.label,
        kind: session.kind,
        mode: session.mode,
        status: session.status,
        plannedSeconds: session.plannedSeconds,
        startedAt: new Date(startedAt),
        endsAt: end === null ? null : new Date(end),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
      .onConflictDoNothing({ target: focusSessions.id }),
  )
  const ids = picked.map((t) => t.id)
  for (const id of ids) writes.push(startTaskIfOpen(db, userId, id))
  // Both pads as the batch leaves them, for the device to settle on.
  if (focus) {
    writes.push(
      db.select({ text: scratchpads.text }).from(scratchpads).where(eq(scratchpads.userId, userId)),
      db.select({ text: todoPads.text }).from(todoPads).where(eq(todoPads.userId, userId)),
    )
  }
  const results = await runBatch(db, writes)
  const pads = focus ? { scratchpad: textOf(results.at(-2)), todoPad: textOf(results.at(-1)) } : null

  return { session, tasks: await getTasks(db, userId, ids), ended, removed, pads }
}

/**
 * Pause, resume, end or extend a session at the moment the command was tapped.
 * A focus session that this ends takes the scratchpad into its notes. Returns
 * the session as it stands afterwards, or null when there's no such session
 * (deleted on another device).
 */
export async function runFocusCommand(
  db: DB,
  userId: string,
  input: FocusCommandInput,
  now: number = Date.now(),
): Promise<FocusSession | null> {
  const { id, type, at, scratchpad } = focusCommandInput.parse(input)
  const [[row], savedPad] = await Promise.all([
    db.select().from(focusSessions).where(mine(userId, id)).limit(1),
    type === 'end' ? getScratchpad(db, userId) : null,
  ])
  if (!row) return null
  const pad = savedPad ? padToTake(savedPad.text, scratchpad) : { text: '' }
  const before = toFocusSession(row)
  const after = applyCommand(before, { type, at: tapTime(at, now) })
  if (after === before) return before
  // Only over the state that was read: if the cron or another device moved it
  // in between, theirs stands and is what goes back.
  const unmoved = and(mine(userId, id), eq(focusSessions.status, row.status), eq(focusSessions.updatedAt, row.updatedAt))
  const set = clockColumns(after, now)
  const takesPad = after.kind === 'focus' && !isLive(after) && pad.text.trim() !== ''
  if (takesPad) set.notes = addScratchpadNotes(after.notes, pad.text)
  const write = db.update(focusSessions).set(set).where(unmoved).returning()
  const [saved] = takesPad
    ? ((await runBatch(db, [emptyPad(db, userId, pad, unmoved, now), write]))[1] as FocusSessionRow[])
    : await write
  if (saved) return toFocusSession(saved)
  const [current] = await db.select().from(focusSessions).where(mine(userId, id)).limit(1)
  return current ? toFocusSession(current) : null
}

/**
 * The Timer's turn with the pads, the way a focus session has them: a timer put
 * away becomes a `timer` row of its own, for the Timer's history, and takes the
 * scratchpad into its notes, and one starting brings the Todo pad over. A run
 * put away at once with nothing on the pad leaves no row. A live session owns
 * the pads, so while one runs they stay as they are: the run is still kept,
 * with no notes. The start becomes the account's timer, and a put
 * away ends it unless another device has started another since. Sending the
 * same tap again changes nothing.
 */
export async function handTimerPads(
  db: DB,
  userId: string,
  input: TimerPadsInput,
  now: number = Date.now(),
): Promise<{ session: FocusSession | null; pads: FocusPads; timer: TimerState | null }> {
  const { ended, starts, scratchpad: padEdit, todoPad: todoEdit } = timerPadsInput.parse(input)
  const [rows, timerRow, scratchpad, todoPad] = await Promise.all([
    db
      .select()
      .from(focusSessions)
      .where(
        and(
          eq(focusSessions.userId, userId),
          or(inArray(focusSessions.status, LIVE), ended && eq(focusSessions.id, ended.id)),
        ),
      ),
    readTimer(db, userId),
    getScratchpad(db, userId),
    getTodoPad(db, userId),
  ])

  const timer = timerOf(timerRow, now)
  const already = rows.find((r) => r.id === ended?.id)
  if (already || (starts && timer?.id === starts.id)) {
    return {
      session: already ? toFocusSession(already) : null,
      pads: { scratchpad: scratchpad.text, todoPad: todoPad.text },
      timer,
    }
  }

  const live = rows.some(isLive)
  const pad = padToTake(scratchpad.text, padEdit)
  const takesPad = ended !== undefined && !live && pad.text.trim() !== ''
  // Done before the end: whatever state it's in on the server, that run is over.
  const early = ended?.ran !== undefined
  const writes: BatchItem<'sqlite'>[] = []
  if (starts) {
    writes.push(...timerWrites(db, userId, { ...starts, status: 'running' }, timerRow, now))
  } else if (ended && (early ? timer?.id === ended.id : sameTimer(timer, { ...ended, status: 'done' }))) {
    writes.push(...timerWrites(db, userId, null, timerRow, now))
  }
  const ran = ended ? (ended.ran ?? ended.seconds) : 0
  let session: FocusSession | null = null
  if (ended && (takesPad || ran > 0)) {
    const endedAt = tapTime(ended.doneAt, now)
    session = {
      id: ended.id,
      tasks: [],
      label: ended.label,
      kind: 'timer',
      mode: 'timer',
      status: 'completed',
      plannedSeconds: ended.seconds,
      startedAt: endedAt - ran * 1000,
      pausedAt: null,
      pausedSeconds: 0,
      endedAt,
      focusedSeconds: ran,
      notes: takesPad ? addScratchpadNotes('', pad.text) : '',
    }
    writes.push(
      db.insert(focusSessions).values({
        ...session,
        userId,
        startedAt: new Date(session.startedAt),
        pausedAt: null,
        endedAt: new Date(endedAt),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      }),
    )
    // After the row, which is what lets it go through.
    if (takesPad) writes.push(emptyPad(db, userId, pad, mine(userId, ended.id), now))
  }
  if (starts && !live) {
    const todo = {
      text: todoEdit ?? todoPad.text,
      edit: todoEdit !== undefined,
      scratchpad: takesPad ? '' : scratchpad.text,
      noScratchpad: scratchpad.updatedAt === null,
    }
    writes.push(...bringTodoPad(db, userId, todo, now))
  }
  // The timer and both pads as the batch leaves them, for the device to settle on.
  writes.push(
    db.select().from(timers).where(eq(timers.userId, userId)),
    db.select({ text: scratchpads.text }).from(scratchpads).where(eq(scratchpads.userId, userId)),
    db.select({ text: todoPads.text }).from(todoPads).where(eq(todoPads.userId, userId)),
  )
  const results = await runBatch(db, writes)
  return {
    session,
    pads: { scratchpad: textOf(results.at(-2)), todoPad: textOf(results.at(-1)) },
    timer: timerOf((results.at(-3) as TimerRow[])[0], now),
  }
}

/**
 * Change a session's notes, its tasks or label, or how long an ended one ran.
 * Putting a live focus session on a task starts the task if it's still open,
 * the same as starting on it. Null when there's no such session.
 */
export async function updateFocusSession(
  db: DB,
  userId: string,
  input: FocusUpdateInput,
  now: number = Date.now(),
): Promise<FocusUpdateResult | null> {
  const data = focusUpdateInput.parse(input)
  const [[row], titles] = await Promise.all([
    db.select().from(focusSessions).where(mine(userId, data.id)).limit(1),
    taskTitles(db, userId, data.taskIds ?? []),
  ])
  if (!row) return null
  const patch: Partial<FocusSessionRow> = { updatedAt: new Date(now) }
  if (data.notes !== undefined) patch.notes = data.notes
  let starts: string[] = []
  if (data.taskIds?.length) {
    if (row.kind === 'break') throw new Error("A break isn't on a task.")
    const picked = pickFocusTasks(data.taskIds, (id) => titles.get(id), row.tasks)
    if (!picked.length) throw new Error('Task not found')
    patch.tasks = picked
    patch.label = ''
    // Only the tasks it wasn't on already, and only while it's live.
    if (isLive(row)) starts = picked.map((t) => t.id).filter((id) => titles.has(id) && !isOnTask(row, id))
  } else if (data.taskIds !== undefined || data.label !== undefined) {
    patch.tasks = []
    if (data.label !== undefined) patch.label = data.label.trim()
  }
  if (data.focusedSeconds !== undefined) {
    if (isLive(row)) throw new Error('Stop the session before changing how long it ran.')
    // The session was that long: it ends that much after it started.
    patch.focusedSeconds = data.focusedSeconds
    patch.endedAt = new Date(row.startedAt.getTime() + (data.focusedSeconds + row.pausedSeconds) * 1000)
  }
  const writes: BatchItem<'sqlite'>[] = [db.update(focusSessions).set(patch).where(mine(userId, data.id))]
  for (const id of starts) writes.push(startTaskIfOpen(db, userId, id))
  await runBatch(db, writes)
  return { session: toFocusSession({ ...row, ...patch }), tasks: await getTasks(db, userId, starts) }
}

export async function deleteFocusSession(db: DB, userId: string, id: string): Promise<{ id: string; deleted: boolean }> {
  const gone = await db.delete(focusSessions).where(mine(userId, id)).returning({ id: focusSessions.id })
  return { id, deleted: gone.length > 0 }
}

/**
 * A page on screen saw a focus countdown reach its end and rang for it, so
 * the cron's push would only say it again: clear the end it's waiting on.
 * Only that end, in case the session has moved since.
 */
export async function acknowledgeTimeUp(db: DB, userId: string, input: FocusTimeUpInput): Promise<{ id: string }> {
  const { id, at } = focusTimeUpInput.parse(input)
  await db
    .update(focusSessions)
    .set({ endsAt: null })
    .where(
      and(
        mine(userId, id),
        eq(focusSessions.kind, 'focus'),
        eq(focusSessions.status, 'running'),
        eq(focusSessions.endsAt, new Date(at)),
      ),
    )
  return { id }
}

// ---- Time's up, from the per-minute cron ----

/** A session whose time came up longer ago than this gets no push: it's old news. */
const ALERT_WITHIN_MS = 10 * 60_000
/** A device that can't be reached within this long doesn't need the push either. */
const ALERT_TTL_S = 600

/**
 * Every running countdown whose end has passed, each returned once, for when
 * no device is looking (a locked phone, a closed laptop). A break closes at
 * its end with its full length, what a device noticing it would do
 * (applyCommand). A focus countdown keeps running, as overtime, until it's
 * stopped: it only has its end cleared, so it isn't taken twice. Each kind is
 * one UPDATE … RETURNING, so however sweeps overlap a row comes back once.
 */
export async function takeDueSessions(db: DB, now: number = Date.now()): Promise<FocusSessionRow[]> {
  const due = (kind: FocusKind) =>
    and(eq(focusSessions.kind, kind), eq(focusSessions.status, 'running'), lte(focusSessions.endsAt, new Date(now)))
  const [breaks, overtime] = await Promise.all([
    db
      .update(focusSessions)
      .set({
        status: 'completed',
        // SET reads the row as it was, so this is the end being cleared below.
        endedAt: sql`${focusSessions.endsAt}`,
        focusedSeconds: sql`${focusSessions.plannedSeconds}`,
        endsAt: null,
        updatedAt: new Date(now),
      })
      .where(due('break'))
      .returning(),
    // Its updated_at stays, so a tap read before this still lands (runFocusCommand).
    db.update(focusSessions).set({ endsAt: null }).where(due('focus')).returning(),
  ])
  return [...breaks, ...overtime]
}

// When a swept session's time came up: a break's end, or the moment a focus
// countdown reached zero (still running, so its end still follows from it).
function upAt(s: FocusSessionRow): number {
  return s.endedAt?.getTime() ?? endsAt(toFocusSession(s)) ?? 0
}

function alertFor(s: FocusSessionRow): PushPayload {
  if (s.kind === 'break') {
    return { title: "Break's over", body: 'Ready for the next one?', url: appPath('/focus'), tag: `focus-${s.id}` }
  }
  const length = formatDuration(s.plannedSeconds ?? 0)
  const name = focusName(s)
  return {
    title: "Time's up",
    body: `${name ? `${length} on ${name}` : `${length} of focus`}. The timer keeps going until you stop it or take a break.`,
    url: appPath('/focus'),
    tag: `focus-${s.id}`,
  }
}

/**
 * Tell the browsers of each session's owner that its time is up: "Time's up"
 * for focus (still running) or "Break's over", opening the timer. Only for
 * sessions whose time came up in the last ten minutes, one notification per
 * session (its tag), and short-lived: a phone that's been off longer than that
 * doesn't need to hear it.
 */
export async function sendFocusAlerts(
  db: DB,
  env: PushEnv,
  due: FocusSessionRow[],
  now: number = Date.now(),
): Promise<{ sent: number; skipped: string | null }> {
  const fresh = due.filter((s) => now - upAt(s) < ALERT_WITHIN_MS)
  if (!fresh.length) return { sent: 0, skipped: null }
  if (!env.VAPID_PRIVATE_JWK) return { sent: 0, skipped: 'no VAPID key configured' }
  const subs = await db.select().from(pushSubscriptions)
  let sent = 0
  for (const s of fresh) {
    const targets = subs.filter((sub) => sub.userId === s.userId)
    if (targets.length) sent += await pushToAll(db, targets, alertFor(s), env, { ttl: ALERT_TTL_S })
  }
  return { sent, skipped: null }
}

/**
 * The cron's whole focus sweep: take what's due, then push about it. Taking
 * it doesn't need VAPID; only the push does.
 */
export async function sweepDueSessions(
  db: DB,
  env: PushEnv,
  now: number = Date.now(),
): Promise<{ due: number; sent: number; skipped: string | null }> {
  const due = await takeDueSessions(db, now)
  const { sent, skipped } = await sendFocusAlerts(db, env, due, now)
  return { due: due.length, sent, skipped }
}

// ---- Reading it back (the MCP tools and the REST API) ----
// Ranges are calendar days in the account timezone, like the agenda. Unlike
// the app, which holds 60 days, these read everything. Breaks never count, and
// Timer runs are read on their own (queryTimerRuns).

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const dayField = z.string().regex(ISO_DATE, 'Use YYYY-MM-DD')
/** The longest range a day-by-day breakdown will list. */
const MAX_DAYS = 366

export const focusRangeInput = z.strictObject({
  from: dayField
    .optional()
    .describe('First day, "YYYY-MM-DD" in the account timezone. Defaults to six days before `to` (a week).'),
  to: dayField.optional().describe('Last day, inclusive, "YYYY-MM-DD" in the account timezone. Defaults to today.'),
})

export const focusSessionsQuery = focusRangeInput.extend({
  taskId: z.string().optional().describe('Only the sessions on this task.'),
  limit: z
    .number()
    .int()
    .positive()
    .max(500)
    .optional()
    .describe('The most sessions to return, newest first. Defaults to 100.'),
})

export const focusStatsInput = focusRangeInput.extend({
  groupBy: z
    .enum(['day', 'task', 'project'])
    .optional()
    .describe(
      'How to split the total: day (every day in the range, empty ones as 0), task, or project (the ' +
        "task's current project). Defaults to day.",
    ),
})

export const timerRunsQuery = focusRangeInput.extend({
  limit: z
    .number()
    .int()
    .positive()
    .max(500)
    .optional()
    .describe('The most runs to return, newest first. Defaults to 100.'),
})

export type FocusSessionsQuery = z.infer<typeof focusSessionsQuery>
export type TimerRunsQuery = z.infer<typeof timerRunsQuery>
export type FocusStatsInput = z.infer<typeof focusStatsInput>

export interface FocusGroup {
  key: string
  label: string
  seconds: number
  sessions: number
}

async function dayRange(db: DB, userId: string, input: { from?: string; to?: string }, now: number) {
  const timezone = await getTimezone(db, userId)
  const to = input.to ?? todayInTimezone(timezone, new Date(now))
  const from = input.from ?? addDays(to, -6)
  if (from > to) throw new Error('`from` is after `to`.')
  return {
    timezone,
    from,
    to,
    since: zonedToUtc(from, '00:00', timezone),
    until: zonedToUtc(addDays(to, 1), '00:00', timezone),
  }
}

function sessionsBetween(db: DB, userId: string, kind: FocusKind, since: number, until: number, taskId?: string) {
  return db
    .select()
    .from(focusSessions)
    .where(
      and(
        eq(focusSessions.userId, userId),
        eq(focusSessions.kind, kind),
        gte(focusSessions.startedAt, new Date(since)),
        lt(focusSessions.startedAt, new Date(until)),
        taskId === undefined ? undefined : onTask(taskId),
      ),
    )
    .orderBy(desc(focusSessions.startedAt))
}

// A live session reads its focus so far rather than the 0 it holds until it ends.
function asRead(row: FocusSessionRow, now: number): FocusSession {
  return asReadSession(toFocusSession(row), now)
}

/** Focus sessions over a range of days, newest first (list_focus_sessions). */
export async function queryFocusSessions(
  db: DB,
  userId: string,
  input: FocusSessionsQuery = {},
  now: number = Date.now(),
): Promise<{ from: string; to: string; timezone: string; count: number; sessions: FocusSession[] }> {
  const q = focusSessionsQuery.parse(input)
  const range = await dayRange(db, userId, q, now)
  const rows = await sessionsBetween(db, userId, 'focus', range.since, range.until, q.taskId)
  return {
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    count: rows.length,
    sessions: rows.slice(0, q.limit ?? 100).map((r) => asRead(r, now)),
  }
}

/** The focus total over a range of days, split by day, task or project (focus_stats). */
export async function focusStats(
  db: DB,
  userId: string,
  input: FocusStatsInput = {},
  now: number = Date.now(),
): Promise<{
  from: string
  to: string
  timezone: string
  groupBy: 'day' | 'task' | 'project'
  totalSeconds: number
  sessions: number
  groups: FocusGroup[]
}> {
  const q = focusStatsInput.parse(input)
  const groupBy = q.groupBy ?? 'day'
  const range = await dayRange(db, userId, q, now)
  if (groupBy === 'day' && diffDays(range.from, range.to) >= MAX_DAYS) {
    throw new Error(`A day-by-day breakdown covers at most ${MAX_DAYS} days: narrow the range, or group by task or project.`)
  }
  // Titles and projects as they are now, all of them in one read each rather
  // than a growing id list (D1's 100-parameter cap).
  const [rows, taskRows, projectRows] = await Promise.all([
    sessionsBetween(db, userId, 'focus', range.since, range.until),
    groupBy === 'day'
      ? []
      : db
          .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId })
          .from(tasks)
          .where(eq(tasks.userId, userId)),
    groupBy === 'project'
      ? db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.userId, userId))
      : [],
  ])
  const taskById = new Map(taskRows.map((t) => [t.id, t]))
  const projectName = new Map(projectRows.map((p) => [p.id, p.name]))

  const groups = new Map<string, FocusGroup>()
  if (groupBy === 'day') {
    for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
      groups.set(day, { key: day, label: day, seconds: 0, sessions: 0 })
    }
  }
  // The groups one session's time goes to: its day; each of its tasks; or the
  // projects those tasks are in, each once. On several tasks it counts in full
  // for every one, so by task or project the groups can add up to more than
  // the total. Words typed instead of a task group by the words.
  const groupsOf = (s: FocusSession): [string, string][] => {
    if (groupBy === 'day') {
      const day = todayInTimezone(range.timezone, new Date(s.startedAt))
      return [[day, day]]
    }
    if (!s.tasks.length) {
      const label = s.label.trim()
      return groupBy === 'task' && label ? [[`label:${label.toLowerCase()}`, label]] : [['none', '(no task)']]
    }
    const keyed = new Map<string, string>()
    for (const t of s.tasks) {
      const task = taskById.get(t.id)
      if (groupBy === 'task') keyed.set(t.id, task?.title ?? t.title)
      else if (!task) keyed.set('none', '(no task)')
      else if (task.projectId) keyed.set(task.projectId, projectName.get(task.projectId) ?? '(deleted project)')
      else keyed.set('inbox', 'Inbox')
    }
    return [...keyed]
  }

  let totalSeconds = 0
  for (const row of rows) {
    const s = asRead(row, now)
    for (const [key, label] of groupsOf(s)) {
      const group = groups.get(key) ?? { key, label, seconds: 0, sessions: 0 }
      group.seconds += s.focusedSeconds
      group.sessions++
      groups.set(key, group)
    }
    totalSeconds += s.focusedSeconds
  }
  const list = [...groups.values()]
  if (groupBy !== 'day') list.sort((a, b) => b.seconds - a.seconds)
  return {
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    groupBy,
    totalSeconds,
    sessions: rows.length,
    groups: list,
  }
}

/** One finished run of the countdown Timer, as its history lists it. */
export interface TimerRun {
  id: string
  label: string
  /** How long it was set for, with any +1 min. */
  seconds: number
  /** How long it ran: all of `seconds`, or less when Done finished it early. */
  ran: number
  finishedEarly: boolean
  startedAt: number
  endedAt: number | null
  /** The scratchpad it took when it was put away, else "". */
  notes: string
}

function toTimerRun(row: FocusSessionRow): TimerRun {
  const seconds = row.plannedSeconds ?? row.focusedSeconds
  return {
    id: row.id,
    label: row.label,
    seconds,
    ran: row.focusedSeconds,
    finishedEarly: row.focusedSeconds < seconds,
    startedAt: row.startedAt.getTime(),
    endedAt: row.endedAt ? row.endedAt.getTime() : null,
    notes: row.notes,
  }
}

/** The Timer's history over a range of days, newest first (list_timer_runs). */
export async function queryTimerRuns(
  db: DB,
  userId: string,
  input: TimerRunsQuery = {},
  now: number = Date.now(),
): Promise<{ from: string; to: string; timezone: string; count: number; totalSeconds: number; runs: TimerRun[] }> {
  const q = timerRunsQuery.parse(input)
  const range = await dayRange(db, userId, q, now)
  const rows = await sessionsBetween(db, userId, 'timer', range.since, range.until)
  return {
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    count: rows.length,
    totalSeconds: rows.reduce((sum, r) => sum + r.focusedSeconds, 0),
    runs: rows.slice(0, q.limit ?? 100).map(toTimerRun),
  }
}

// ---- Driving it from outside the app (the MCP tools and the REST API) ----
// An agent has no device of its own: every tap here is made at the server's
// "now", and the pads go as they're saved, since there's no unsaved edit to
// carry. Underneath it's the same start and command the app sends.

/** A live session as an agent reads it: the clock worked out for `now`. */
export interface LiveFocus extends FocusSession {
  /** What's left of a countdown, 0 once it's up; null for a stopwatch. */
  remainingSeconds: number | null
  /** How far a focus countdown has run past its end; 0 otherwise. */
  overtimeSeconds: number
  /** When a running countdown reaches zero (epoch ms); null while paused, and for a stopwatch. */
  endsAt: number | null
}

function liveView(s: FocusSession, now: number): LiveFocus {
  return {
    ...asReadSession(s, now),
    remainingSeconds: remainingSecondsAt(s, now),
    overtimeSeconds: overtimeSecondsAt(s, now),
    endsAt: endsAt(s),
  }
}

function asReadSession(s: FocusSession, now: number): FocusSession {
  return isLive(s) ? { ...s, focusedSeconds: focusedSecondsAt(s, now) } : s
}

// The live focus session or break, if any. A break whose time is up has ended,
// whether or not the cron has closed it yet.
async function liveSession(db: DB, userId: string, now: number): Promise<FocusSession | null> {
  const [row] = await db
    .select()
    .from(focusSessions)
    .where(
      and(
        eq(focusSessions.userId, userId),
        inArray(focusSessions.kind, ['focus', 'break']),
        inArray(focusSessions.status, LIVE),
      ),
    )
    .orderBy(desc(focusSessions.startedAt))
    .limit(1)
  if (!row) return null
  const s = toFocusSession(row)
  const end = endsAt(s)
  return s.kind === 'break' && end !== null && end <= now ? null : s
}

/** The focus session or break running now, or null (get_focus). */
export async function getLiveFocus(
  db: DB,
  userId: string,
  now: number = Date.now(),
): Promise<{ session: LiveFocus | null }> {
  const s = await liveSession(db, userId, now)
  return { session: s && liveView(s, now) }
}

export const focusStartToolInput = z.strictObject({
  kind: z
    .enum(['focus', 'break'])
    .optional()
    .describe('focus (the default) or break. A break is never on a task and leaves both pads alone.'),
  mode: z
    .enum(['timer', 'stopwatch'])
    .optional()
    .describe(
      'timer (the default): a countdown of `minutes`. stopwatch: counts up until it is stopped. A break is ' +
        'always a countdown.',
    ),
  minutes: z
    .number()
    .int()
    .min(1)
    .max(MAX_COUNTDOWN_SECONDS / 60)
    .optional()
    .describe('A countdown\'s length. Defaults to 25 for focus and 5 for a break. Not for a stopwatch.'),
  taskIds: taskIdList.optional().describe('The tasks it is on, in order. Open ones move to in progress.'),
  label: z.string().max(300).optional().describe('Free text instead of a task, e.g. "Reading". Ignored when a task is found.'),
})
export type FocusStartToolInput = z.infer<typeof focusStartToolInput>

/** Start a focus session or break now (start_focus): the same start the app sends. */
export async function startFocusNow(
  db: DB,
  userId: string,
  input: FocusStartToolInput,
  now: number = Date.now(),
): Promise<{ session: LiveFocus; ended: FocusSession[]; tasks: Task[]; pads: FocusPads | null }> {
  const data = focusStartToolInput.parse(input)
  const kind = data.kind ?? 'focus'
  const mode = data.mode ?? 'timer'
  if (kind === 'break' && mode === 'stopwatch') throw new Error('A break is always a countdown.')
  if (mode === 'stopwatch' && data.minutes !== undefined) throw new Error('A stopwatch has no length: leave out `minutes`.')
  const minutes = data.minutes ?? (kind === 'break' ? 5 : 25)
  const result = await startFocusSession(
    db,
    userId,
    {
      id: newId('focus'),
      kind,
      mode,
      plannedSeconds: mode === 'timer' ? minutes * 60 : null,
      taskIds: data.taskIds ?? [],
      label: data.label ?? (kind === 'break' ? 'Break' : ''),
      startedAt: now,
    },
    now,
  )
  return { session: liveView(result.session, now), ended: result.ended, tasks: result.tasks, pads: result.pads }
}

export const focusActionInput = z.strictObject({
  action: z
    .enum(['pause', 'resume', 'stop', 'extend'])
    .describe('pause, resume, stop (ends it and keeps the record), or extend (a break\'s +5 min).'),
  id: z.string().optional().describe('The session. Defaults to the one running now.'),
})
export type FocusActionInput = z.infer<typeof focusActionInput>

/** Pause, resume, stop or extend a session now (focus_action): the same command the app sends. */
export async function runFocusAction(
  db: DB,
  userId: string,
  input: FocusActionInput,
  now: number = Date.now(),
): Promise<{ session: LiveFocus }> {
  const { action, id } = focusActionInput.parse(input)
  const target = id ?? (await liveSession(db, userId, now))?.id
  if (!target) throw new Error('No focus session or break is running.')
  if (action === 'extend') {
    const [row] = await db.select({ kind: focusSessions.kind }).from(focusSessions).where(mine(userId, target)).limit(1)
    if (row && row.kind !== 'break') throw new Error('Only a break can be extended: a focus countdown runs on past its end anyway.')
  }
  const type = action === 'stop' ? 'end' : action
  const session = await runFocusCommand(db, userId, { id: target, type, at: now }, now)
  if (!session) throw new Error('Focus session not found')
  return { session: liveView(session, now) }
}
