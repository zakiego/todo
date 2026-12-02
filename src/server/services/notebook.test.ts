// Service tests for the Notebook: as many notebooks as the user likes, each a
// title and a page replaced whole by each save, run against a real in-memory
// SQLite built from the shipped migrations.
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { NOTEBOOK_PAGE_MAX } from '@/lib/constants'
import { freshDb } from './test-db'
import {
  applyNotebookEdits,
  createNotebook,
  deleteNotebook,
  getNotebook,
  listNotebooks,
  renameNotebook,
  setNotebookText,
  updateNotebook,
} from './notebook'

const USER = 'user_test'
const OTHER = 'user_other'
const T0 = Date.UTC(2026, 10, 18, 9, 0, 0)
const NB = 'nb_test1'

let db: DB
beforeEach(async () => {
  db = freshDb()
  for (const id of [USER, OTHER]) {
    await db.insert(schema.user).values({
      id,
      name: id,
      email: `${id}@example.com`,
      createdAt: new Date(T0),
      updatedAt: new Date(T0),
    })
  }
})

describe('notebooks', () => {
  it('starts a notebook empty, untitled unless named', async () => {
    const made = await createNotebook(db, USER, { id: NB }, T0)
    expect(made).toEqual({ id: NB, title: '', text: '', createdAt: T0, updatedAt: T0 })
    const named = await createNotebook(db, USER, { title: '  Trip \n plans ' }, T0)
    expect(named.id).toMatch(/^nb_/)
    expect(named.title).toBe('Trip plans')
  })

  it('makes one only once when the same id comes again', async () => {
    await createNotebook(db, USER, { id: NB, title: 'First' }, T0)
    expect((await createNotebook(db, USER, { id: NB, title: 'Again' }, T0 + 1)).title).toBe('First')
    expect(await db.select().from(schema.notebooks)).toHaveLength(1)
  })

  it('holds several at once, the last changed first, each account apart', async () => {
    await createNotebook(db, USER, { id: 'nb_a', title: 'A' }, T0)
    await createNotebook(db, USER, { id: 'nb_b', title: 'B' }, T0 + 1000)
    await setNotebookText(db, USER, { id: 'nb_a', text: '## Plan\n- call budi' }, T0 + 2000)
    const list = await listNotebooks(db, USER)
    expect(list.map((n) => [n.id, n.preview])).toEqual([
      ['nb_a', 'Plan'],
      ['nb_b', ''],
    ])
    expect(await listNotebooks(db, OTHER)).toEqual([])
    await expect(getNotebook(db, OTHER, { id: 'nb_a' })).rejects.toThrow(/No notebook/)
  })

  it('keeps the text exactly as written, and makes no tasks', async () => {
    await createNotebook(db, USER, { id: NB }, T0)
    const text = 'Inbox:\n1. Groceries\n2. Laundry\n\nAcme:\n1. A'
    await setNotebookText(db, USER, { id: NB, text }, T0 + 1000)
    expect(await getNotebook(db, USER, { id: NB })).toEqual({ id: NB, title: '', text, createdAt: T0, updatedAt: T0 + 1000 })
    expect(await db.select().from(schema.tasks)).toEqual([])
    expect(await db.select().from(schema.projects)).toEqual([])
  })

  it('keeps an emptied notebook', async () => {
    await createNotebook(db, USER, { id: NB }, T0)
    await setNotebookText(db, USER, { id: NB, text: 'note' }, T0)
    await setNotebookText(db, USER, { id: NB, text: '' }, T0)
    expect(await db.select().from(schema.notebooks)).toHaveLength(1)
  })

  it('brings back a notebook deleted elsewhere rather than lose a save', async () => {
    await setNotebookText(db, USER, { id: NB, text: 'typed offline' }, T0)
    expect((await getNotebook(db, USER, { id: NB })).text).toBe('typed offline')
  })

  it("won't save over another account's notebook", async () => {
    await createNotebook(db, OTHER, { id: NB, title: 'Theirs' }, T0)
    await expect(setNotebookText(db, USER, { id: NB, text: 'mine' }, T0)).rejects.toThrow()
    expect((await getNotebook(db, OTHER, { id: NB })).text).toBe('')
  })

  it('renames and deletes', async () => {
    await createNotebook(db, USER, { id: NB }, T0)
    expect((await renameNotebook(db, USER, { id: NB, title: 'Ideas' }, T0 + 1)).title).toBe('Ideas')
    expect(await deleteNotebook(db, OTHER, { id: NB })).toEqual({ deleted: false })
    expect(await deleteNotebook(db, USER, { id: NB })).toEqual({ deleted: true })
    expect(await listNotebooks(db, USER)).toEqual([])
  })

  it('refuses a bad id or a page too long', async () => {
    await expect(setNotebookText(db, USER, { id: '2026-11-18', text: 'x' })).rejects.toThrow()
    await expect(setNotebookText(db, USER, { id: NB, text: 'x'.repeat(NOTEBOOK_PAGE_MAX + 1) })).rejects.toThrow()
  })
})

describe('changing a notebook (MCP and the assistant)', () => {
  const PAGE = '## Plan\n- call budi\n- draft notes\n\nLater: gym'
  beforeEach(async () => {
    await createNotebook(db, USER, { id: NB, title: 'Week' }, T0)
  })

  it('changes only the text each edit names, in order', async () => {
    await setNotebookText(db, USER, { id: NB, text: PAGE }, T0)
    const page = await updateNotebook(
      db,
      USER,
      { id: NB, edits: [{ find: '- call budi\n- draft notes', replace: '- [ ] Call Budi\n- [ ] Draft the notes' }, { find: 'Budi', replace: 'Budi (10:00)' }] },
      T0 + 1000,
    )
    expect(page.text).toBe('## Plan\n- [ ] Call Budi (10:00)\n- [ ] Draft the notes\n\nLater: gym')
    expect(page.updatedAt).toBe(T0 + 1000)
    expect((await getNotebook(db, USER, { id: NB })).text).toBe(page.text)
  })

  it("turns an edit down when its text isn't there once, and leaves the page alone", async () => {
    await setNotebookText(db, USER, { id: NB, text: '- a\n- a\n- b' }, T0)
    await expect(updateNotebook(db, USER, { id: NB, edits: [{ find: '- c', replace: 'x' }] })).rejects.toThrow(/isn't on the page/)
    await expect(updateNotebook(db, USER, { id: NB, edits: [{ find: '- a', replace: 'x' }] })).rejects.toThrow(/more than once/)
    expect((await getNotebook(db, USER, { id: NB })).text).toBe('- a\n- a\n- b')
  })

  it('adds lines on a new line at the end, and starts an empty page with them', async () => {
    expect((await updateNotebook(db, USER, { id: NB, append: 'first' })).text).toBe('first')
    expect((await updateNotebook(db, USER, { id: NB, append: 'two' })).text).toBe('first\ntwo')
  })

  it('replaces the whole page, or empties it', async () => {
    await setNotebookText(db, USER, { id: NB, text: 'old' }, T0)
    expect((await updateNotebook(db, USER, { id: NB, text: 'new' })).text).toBe('new')
    expect((await updateNotebook(db, USER, { id: NB, text: '' })).text).toBe('')
  })

  it('renames, alone or with a change to the page', async () => {
    expect(await updateNotebook(db, USER, { id: NB, title: 'Next week' })).toMatchObject({ title: 'Next week', text: '' })
    expect(await updateNotebook(db, USER, { id: NB, title: 'Plan', append: 'x' })).toMatchObject({ title: 'Plan', text: 'x' })
  })

  it('takes something to change, and at most one way to change the page', async () => {
    await expect(updateNotebook(db, USER, { id: NB } as never)).rejects.toThrow()
    await expect(updateNotebook(db, USER, { id: NB, text: 'a', append: 'b' } as never)).rejects.toThrow()
    await expect(updateNotebook(db, USER, { id: 'nb_missing', append: 'b' })).rejects.toThrow(/No notebook/)
  })

  it('refuses a change that would make the page too long', async () => {
    await setNotebookText(db, USER, { id: NB, text: 'x'.repeat(NOTEBOOK_PAGE_MAX - 1) }, T0)
    await expect(updateNotebook(db, USER, { id: NB, append: 'yy' })).rejects.toThrow(/longer than/)
  })

  it('turns a change down when the page was saved again in between', async () => {
    await setNotebookText(db, USER, { id: NB, text: 'typed' }, T0)
    // The app saves the user's typing between the read and the write.
    const select = db.select.bind(db)
    let once = false
    db.select = ((...args: Parameters<typeof db.select>) => {
      const query = select(...args)
      if (once) return query
      once = true
      const from = query.from.bind(query)
      return Object.assign(query, {
        from: (...f: Parameters<typeof query.from>) => {
          const q = from(...f)
          const where = q.where.bind(q)
          return Object.assign(q, {
            where: (...w: Parameters<typeof q.where>) => {
              const r = where(...w)
              const limit = r.limit.bind(r)
              return Object.assign(r, {
                limit: async (n: number) => {
                  const rows = await limit(n)
                  await setNotebookText(db, USER, { id: NB, text: 'typed more' }, T0 + 500)
                  return rows
                },
              })
            },
          })
        },
      })
    }) as typeof db.select
    await expect(updateNotebook(db, USER, { id: NB, append: 'from the assistant' })).rejects.toThrow(/changed while/)
    db.select = select
    expect((await getNotebook(db, USER, { id: NB })).text).toBe('typed more')
  })

  it('applies edits as plain text, not patterns', () => {
    expect(applyNotebookEdits('cost: $5 (maybe)', [{ find: '$5 (maybe)', replace: '$6' }])).toBe('cost: $6')
  })
})
