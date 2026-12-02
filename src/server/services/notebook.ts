// The Notebook: the user's notebooks, each a title and one page of free-form
// text that has nothing to do with the tasks. A save replaces the whole page
// and the last one wins. An emptied notebook stays until it's deleted.
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { notebooks } from '@/db/schema'
import { NOTEBOOK_PAGE_MAX, NOTEBOOK_TITLE_MAX } from '@/lib/constants'
import { notebookPreview } from '@/lib/notebook-format'

const id = z
  .string()
  .regex(/^nb_[a-z0-9]{1,40}$/, 'Expected a notebook id like nb_…')
  .describe('The notebook\'s id ("nb_…"), from list_notebooks.')
const title = z.string().max(NOTEBOOK_TITLE_MAX).describe('The notebook\'s title. "" leaves it untitled.')
/** A title on one line, without the spaces around it. */
const tidyTitle = (s: string) => s.replace(/\s+/g, ' ').trim()
const page = z.string().max(NOTEBOOK_PAGE_MAX)

export const notebookIdInput = z.strictObject({ id })

export const notebookCreateInput = z.strictObject({
  id: id.optional().describe('Leave it out: one is made.'),
  title: title.optional(),
  text: page.optional().describe('What the page starts with. Markdown.'),
})
export type NotebookCreateInput = z.infer<typeof notebookCreateInput>

export const notebookTextInput = z.strictObject({ id, text: page })
export const notebookRenameInput = z.strictObject({ id, title })

export interface Notebook {
  id: string
  title: string
  text: string
  createdAt: number
  /** When it was last changed (epoch ms). */
  updatedAt: number
}

/** A notebook in a list: its page cut down to a line. */
export interface NotebookSummary {
  id: string
  title: string
  preview: string
  createdAt: number
  updatedAt: number
}

type Row = typeof notebooks.$inferSelect

const toNotebook = (r: Pick<Row, 'id' | 'title' | 'text' | 'createdAt' | 'updatedAt'>): Notebook => ({
  id: r.id,
  title: r.title,
  text: r.text,
  createdAt: r.createdAt.getTime(),
  updatedAt: r.updatedAt.getTime(),
})

const mine = (userId: string, notebookId: string) => and(eq(notebooks.userId, userId), eq(notebooks.id, notebookId))

const newNotebookId = () => `nb_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`

/** Every notebook, the last changed first. */
export async function listNotebooks(db: DB, userId: string): Promise<NotebookSummary[]> {
  const rows = await db
    .select()
    .from(notebooks)
    .where(eq(notebooks.userId, userId))
    .orderBy(desc(notebooks.updatedAt), desc(notebooks.id))
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    preview: notebookPreview(r.text),
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
  }))
}

export async function getNotebook(db: DB, userId: string, input: { id: string }): Promise<Notebook> {
  const { id: notebookId } = notebookIdInput.parse(input)
  const [row] = await db.select().from(notebooks).where(mine(userId, notebookId)).limit(1)
  if (!row) throw new Error(`No notebook with id ${notebookId}. Find it with list_notebooks.`)
  return toNotebook(row)
}

// The app names the id itself, so a notebook made offline opens at once. Made
// twice (a retry), the second does nothing and returns the first.
export async function createNotebook(
  db: DB,
  userId: string,
  input: NotebookCreateInput,
  now = Date.now(),
): Promise<Notebook> {
  const parsed = notebookCreateInput.parse(input)
  const notebookId = parsed.id ?? newNotebookId()
  const at = new Date(now)
  const [row] = await db
    .insert(notebooks)
    .values({ id: notebookId, userId, title: tidyTitle(parsed.title ?? ''), text: parsed.text ?? '', createdAt: at, updatedAt: at })
    .onConflictDoNothing()
    .returning()
  if (row) return toNotebook(row)
  return getNotebook(db, userId, { id: notebookId })
}

// The app's save: the whole page. One that comes in for a notebook deleted on
// another device brings it back, untitled, rather than lose what was typed.
export async function setNotebookText(
  db: DB,
  userId: string,
  input: z.infer<typeof notebookTextInput>,
  now = Date.now(),
): Promise<Notebook> {
  const { id: notebookId, text } = notebookTextInput.parse(input)
  const at = new Date(now)
  const [row] = await db
    .insert(notebooks)
    .values({ id: notebookId, userId, title: '', text, createdAt: at, updatedAt: at })
    .onConflictDoUpdate({ target: notebooks.id, set: { text, updatedAt: at }, setWhere: eq(notebooks.userId, userId) })
    .returning()
  if (!row) throw new Error(`No notebook with id ${notebookId}.`)
  return toNotebook(row)
}

export async function renameNotebook(
  db: DB,
  userId: string,
  input: z.infer<typeof notebookRenameInput>,
  now = Date.now(),
): Promise<Notebook> {
  const { id: notebookId, title: next } = notebookRenameInput.parse(input)
  const [row] = await db
    .update(notebooks)
    .set({ title: tidyTitle(next), updatedAt: new Date(now) })
    .where(mine(userId, notebookId))
    .returning()
  if (!row) throw new Error(`No notebook with id ${notebookId}. Find it with list_notebooks.`)
  return toNotebook(row)
}

export async function deleteNotebook(db: DB, userId: string, input: { id: string }): Promise<{ deleted: boolean }> {
  const { id: notebookId } = notebookIdInput.parse(input)
  const rows = await db.delete(notebooks).where(mine(userId, notebookId)).returning({ id: notebooks.id })
  return { deleted: rows.length > 0 }
}

// For MCP and the assistant: retitle a notebook, change its page by exact
// edits, by adding lines at its end, or by replacing all of it. Edits change
// only the text they name, so the assistant can tidy what the user pointed at
// and leave the rest as typed.
export const notebookUpdateInput = z
  .strictObject({
    id,
    title: title.optional().describe('A new title. "" leaves it untitled.'),
    edits: z
      .array(
        z.strictObject({
          find: z.string().min(1).max(NOTEBOOK_PAGE_MAX).describe('Text on the page now, copied exactly. It must be there once.'),
          replace: z.string().max(NOTEBOOK_PAGE_MAX).describe('What it becomes. "" removes it.'),
        }),
      )
      .min(1)
      .max(50)
      .optional()
      .describe('Changes to parts of the page, applied in order.'),
    append: z
      .string()
      .min(1)
      .max(NOTEBOOK_PAGE_MAX)
      .optional()
      .describe('Lines to add at the end, below what is there.'),
    text: page.optional().describe('The whole page, replacing what is there. "" empties it.'),
  })
  .refine((v) => [v.edits, v.append, v.text].filter((x) => x !== undefined).length <= 1, {
    message: 'Pass at most one of `edits`, `append` or `text`.',
  })
  .refine((v) => [v.title, v.edits, v.append, v.text].some((x) => x !== undefined), {
    message: 'Pass `title`, or one of `edits`, `append` or `text`.',
  })
export type NotebookUpdateInput = z.infer<typeof notebookUpdateInput>

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s)

/** The page with each edit made in turn. Throws when a `find` isn't there exactly once. */
export function applyNotebookEdits(text: string, edits: { find: string; replace: string }[]): string {
  let out = text
  for (const { find, replace } of edits) {
    const at = out.indexOf(find)
    if (at === -1) {
      throw new Error(`"${clip(find)}" isn't on the page. Read it again with get_notebook and copy the text exactly.`)
    }
    if (out.indexOf(find, at + 1) !== -1) {
      throw new Error(`"${clip(find)}" is on the page more than once. Take in more of the text around it.`)
    }
    out = out.slice(0, at) + replace + out.slice(at + find.length)
  }
  return out
}

export async function updateNotebook(
  db: DB,
  userId: string,
  input: NotebookUpdateInput,
  now = Date.now(),
): Promise<Notebook> {
  const { id: notebookId, title: nextTitle, edits, append, text } = notebookUpdateInput.parse(input)
  const [row] = await db.select().from(notebooks).where(mine(userId, notebookId)).limit(1)
  if (!row) throw new Error(`No notebook with id ${notebookId}. Find it with list_notebooks.`)
  const current = row.text
  const next =
    text !== undefined
      ? text
      : edits
        ? applyNotebookEdits(current, edits)
        : append !== undefined
          ? current && !current.endsWith('\n')
            ? `${current}\n${append}`
            : `${current}${append}`
          : current
  if (next.length > NOTEBOOK_PAGE_MAX) {
    throw new Error(`That would make the page longer than ${NOTEBOOK_PAGE_MAX.toLocaleString('en-US')} characters.`)
  }

  // Written only over the text it was worked out from: a save from the app in
  // between (the user still typing) isn't lost, the change is turned down instead.
  const [written] = await db
    .update(notebooks)
    .set({ text: next, title: nextTitle === undefined ? row.title : tidyTitle(nextTitle), updatedAt: new Date(now) })
    .where(and(mine(userId, notebookId), eq(notebooks.text, current)))
    .returning()
  if (!written) {
    throw new Error('The notebook changed while this was being worked out. Read it again with get_notebook.')
  }
  return toNotebook(written)
}
