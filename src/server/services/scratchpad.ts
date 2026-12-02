// The Focus screen's two pads, each one free-form note per account: the
// scratchpad, for whatever comes to mind mid-session, and its Todo pad, for
// what the next session is for. A save replaces the whole text and the last one
// wins; each device keeps its own copy meanwhile (src/lib/scratchpad.ts). A
// focus session's start brings the Todo pad over onto the scratchpad
// (src/server/services/focus.ts).
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { scratchpads, todoPads } from '@/db/schema'
import { SCRATCHPAD_MAX } from '@/lib/constants'

export const scratchpadInput = z.object({
  text: z.string().max(SCRATCHPAD_MAX),
})
export type ScratchpadInput = z.infer<typeof scratchpadInput>

export interface Scratchpad {
  text: string
  /** When it was last saved (epoch ms), or null if it never was. */
  updatedAt: number | null
}

export async function getScratchpad(db: DB, userId: string): Promise<Scratchpad> {
  const [row] = await db
    .select({ text: scratchpads.text, updatedAt: scratchpads.updatedAt })
    .from(scratchpads)
    .where(eq(scratchpads.userId, userId))
    .limit(1)
  return row ? { text: row.text, updatedAt: row.updatedAt.getTime() } : { text: '', updatedAt: null }
}

export async function setScratchpad(
  db: DB,
  userId: string,
  input: ScratchpadInput,
  now = Date.now(),
): Promise<Scratchpad> {
  const updatedAt = new Date(now)
  await db
    .insert(scratchpads)
    .values({ userId, text: input.text, updatedAt })
    .onConflictDoUpdate({ target: scratchpads.userId, set: { text: input.text, updatedAt } })
  return { text: input.text, updatedAt: now }
}

export async function getTodoPad(db: DB, userId: string): Promise<Scratchpad> {
  const [row] = await db
    .select({ text: todoPads.text, updatedAt: todoPads.updatedAt })
    .from(todoPads)
    .where(eq(todoPads.userId, userId))
    .limit(1)
  return row ? { text: row.text, updatedAt: row.updatedAt.getTime() } : { text: '', updatedAt: null }
}

export async function setTodoPad(
  db: DB,
  userId: string,
  input: ScratchpadInput,
  now = Date.now(),
): Promise<Scratchpad> {
  const updatedAt = new Date(now)
  await db
    .insert(todoPads)
    .values({ userId, text: input.text, updatedAt })
    .onConflictDoUpdate({ target: todoPads.userId, set: { text: input.text, updatedAt } })
  return { text: input.text, updatedAt: now }
}

// For MCP and the REST API: replace a whole pad, or add lines at its end.
export const padUpdateInput = z
  .strictObject({
    text: z
      .string()
      .max(SCRATCHPAD_MAX)
      .optional()
      .describe('The whole pad, replacing what is there. "" empties it.'),
    append: z
      .string()
      .min(1)
      .max(SCRATCHPAD_MAX)
      .optional()
      .describe('Lines to add at the end, below what is there, e.g. "- [ ] Reply to Budi".'),
  })
  .refine((v) => (v.text === undefined) !== (v.append === undefined), {
    message: 'Pass either `text` or `append`, not both.',
  })
export type PadUpdateInput = z.infer<typeof padUpdateInput>
export const todoPadUpdateInput = padUpdateInput
export type TodoPadUpdateInput = PadUpdateInput

async function updatePad(
  input: PadUpdateInput,
  name: string,
  get: () => Promise<Scratchpad>,
  set: (text: string) => Promise<Scratchpad>,
): Promise<Scratchpad> {
  const { text, append } = padUpdateInput.parse(input)
  if (text !== undefined) return set(text)
  const lines = (append ?? '').trimEnd()
  const before = (await get()).text.trimEnd()
  const next = before && lines ? `${before}\n${lines}` : before || lines
  if (next.length > SCRATCHPAD_MAX) {
    throw new Error(`That would take the ${name} past ${SCRATCHPAD_MAX.toLocaleString('en-US')} characters.`)
  }
  return set(next)
}

export function updateTodoPad(db: DB, userId: string, input: PadUpdateInput, now = Date.now()): Promise<Scratchpad> {
  return updatePad(
    input,
    'Todo pad',
    () => getTodoPad(db, userId),
    (text) => setTodoPad(db, userId, { text }, now),
  )
}

export function updateScratchpad(db: DB, userId: string, input: PadUpdateInput, now = Date.now()): Promise<Scratchpad> {
  return updatePad(
    input,
    'scratchpad',
    () => getScratchpad(db, userId),
    (text) => setScratchpad(db, userId, { text }, now),
  )
}
