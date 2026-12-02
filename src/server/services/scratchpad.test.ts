// Service tests for the Focus scratchpad and its Todo pad: one note each per
// account, replaced whole by each save, run against a real in-memory SQLite
// built from the shipped migrations.
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { SCRATCHPAD_MAX } from '@/lib/constants'
import { freshDb } from './test-db'
import { getScratchpad, getTodoPad, scratchpadInput, setScratchpad, setTodoPad, updateTodoPad } from './scratchpad'

const USER = 'user_test'
const OTHER = 'user_other'
const T0 = Date.UTC(2026, 8, 22, 9, 0, 0)

let db: DB
beforeEach(async () => {
  db = freshDb()
  // scratchpads.user_id references the user table.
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

describe('scratchpad', () => {
  it('is empty until the first save', async () => {
    expect(await getScratchpad(db, USER)).toEqual({ text: '', updatedAt: null })
  })

  it('keeps what was saved, and when', async () => {
    const saved = await setScratchpad(db, USER, { text: 'call the bank\nlook up rrule' }, T0)
    expect(saved).toEqual({ text: 'call the bank\nlook up rrule', updatedAt: T0 })
    expect(await getScratchpad(db, USER)).toEqual(saved)
  })

  it('replaces the whole text on the next save, down to nothing', async () => {
    await setScratchpad(db, USER, { text: 'first' }, T0)
    await setScratchpad(db, USER, { text: 'second' }, T0 + 60_000)
    expect(await getScratchpad(db, USER)).toEqual({ text: 'second', updatedAt: T0 + 60_000 })
    await setScratchpad(db, USER, { text: '' }, T0 + 120_000)
    expect(await getScratchpad(db, USER)).toEqual({ text: '', updatedAt: T0 + 120_000 })
    expect(await db.select().from(schema.scratchpads)).toHaveLength(1)
  })

  it("keeps each account's note to itself", async () => {
    await setScratchpad(db, USER, { text: 'mine' }, T0)
    await setScratchpad(db, OTHER, { text: 'theirs' }, T0)
    expect((await getScratchpad(db, USER)).text).toBe('mine')
    expect((await getScratchpad(db, OTHER)).text).toBe('theirs')
  })

  it('refuses a note past the limit', () => {
    expect(scratchpadInput.safeParse({ text: 'x'.repeat(SCRATCHPAD_MAX) }).success).toBe(true)
    expect(scratchpadInput.safeParse({ text: 'x'.repeat(SCRATCHPAD_MAX + 1) }).success).toBe(false)
  })
})

describe('Todo pad', () => {
  it('is empty until the first save, and kept apart from the scratchpad', async () => {
    expect(await getTodoPad(db, USER)).toEqual({ text: '', updatedAt: null })
    await setScratchpad(db, USER, { text: 'stray thought' }, T0)
    const saved = await setTodoPad(db, USER, { text: '## Acme\n- [ ] fix the pin' }, T0)
    expect(saved).toEqual({ text: '## Acme\n- [ ] fix the pin', updatedAt: T0 })
    expect(await getTodoPad(db, USER)).toEqual(saved)
    expect((await getScratchpad(db, USER)).text).toBe('stray thought')
  })

  it("keeps each account's pad to itself", async () => {
    await setTodoPad(db, USER, { text: 'mine' }, T0)
    await setTodoPad(db, OTHER, { text: 'theirs' }, T0)
    expect((await getTodoPad(db, USER)).text).toBe('mine')
    expect((await getTodoPad(db, OTHER)).text).toBe('theirs')
  })

  describe('updateTodoPad', () => {
    it('replaces the whole pad with `text`, down to nothing', async () => {
      await setTodoPad(db, USER, { text: 'first' }, T0)
      expect(await updateTodoPad(db, USER, { text: 'second' }, T0 + 60_000)).toEqual({
        text: 'second',
        updatedAt: T0 + 60_000,
      })
      await updateTodoPad(db, USER, { text: '' }, T0 + 120_000)
      expect((await getTodoPad(db, USER)).text).toBe('')
    })

    it('adds `append` on the lines below what is there', async () => {
      await updateTodoPad(db, USER, { append: '- [ ] call the bank\n' }, T0)
      expect((await getTodoPad(db, USER)).text).toBe('- [ ] call the bank')
      await setTodoPad(db, USER, { text: '## Acme\n- [ ] fix the pin\n\n' }, T0)
      const saved = await updateTodoPad(db, USER, { append: '  - [ ] check the map' }, T0 + 60_000)
      expect(saved.text).toBe('## Acme\n- [ ] fix the pin\n  - [ ] check the map')
    })

    it('takes one of `text` and `append`, not both or neither', async () => {
      await expect(updateTodoPad(db, USER, { text: 'a', append: 'b' })).rejects.toThrow(/either/)
      await expect(updateTodoPad(db, USER, {})).rejects.toThrow(/either/)
    })

    it("refuses an append that won't fit, and leaves the pad as it was", async () => {
      await setTodoPad(db, USER, { text: 'x'.repeat(SCRATCHPAD_MAX - 2) }, T0)
      await expect(updateTodoPad(db, USER, { append: 'yy' })).rejects.toThrow(/past 20,000/)
      expect((await getTodoPad(db, USER)).text).toHaveLength(SCRATCHPAD_MAX - 2)
    })
  })
})
