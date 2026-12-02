// Service tests for the assistant's stored conversations: scoped to their
// user, kept in order, cut back for a rewrite, and stopped by request id. Run
// against a real in-memory SQLite built from the shipped migrations.
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { freshDb } from './test-db'
import {
  TURN_LEASE_MS,
  appendMessages,
  claimTurn,
  deleteThread,
  ensureThread,
  getThread,
  keepTurn,
  listThreads,
  releaseTurn,
  requestStop,
  truncateThread,
} from './chat'

const USER = 'user_test'
const OTHER = 'user_other'
const text = (t: string) => [{ type: 'text', text: t }]

let db: DB
beforeEach(async () => {
  db = freshDb()
  for (const id of [USER, OTHER]) {
    await db.insert(schema.user).values({
      id,
      name: id,
      email: `${id}@example.com`,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    })
  }
})

describe('chat threads', () => {
  it('keeps messages in order and lists the latest thread first', async () => {
    await ensureThread(db, USER, 'chat_a', 'First', 1_000)
    await ensureThread(db, USER, 'chat_b', 'Second', 2_000)
    await appendMessages(db, USER, 'chat_b', 0, [{ role: 'user', content: text('yo') }], 2_500)
    await appendMessages(db, USER, 'chat_a', 0, [{ role: 'user', content: text('hi') }], 3_000)
    await appendMessages(db, USER, 'chat_a', 1, [{ role: 'assistant', content: text('hello') }], 4_000)

    expect((await listThreads(db, USER)).map((t) => t.id)).toEqual(['chat_a', 'chat_b'])
    const found = await getThread(db, USER, 'chat_a')
    expect(found?.messages.map((m) => [m.seq, m.role])).toEqual([
      [0, 'user'],
      [1, 'assistant'],
    ])
  })

  it("keeps each user's threads to themselves", async () => {
    await ensureThread(db, USER, 'chat_a', 'Mine')
    await expect(ensureThread(db, OTHER, 'chat_a', 'Theirs')).rejects.toThrow('Chat not found')
    expect(await getThread(db, OTHER, 'chat_a')).toBeNull()
    expect(await listThreads(db, OTHER)).toEqual([])
    await deleteThread(db, OTHER, 'chat_a')
    expect(await getThread(db, USER, 'chat_a')).not.toBeNull()
  })

  it('drops messages from a position on, and the whole thread on delete', async () => {
    await ensureThread(db, USER, 'chat_a', 'T')
    await appendMessages(db, USER, 'chat_a', 0, ['a', 'b', 'c'].map((t) => ({ role: 'user' as const, content: text(t) })))
    await truncateThread(db, USER, 'chat_a', 1)
    expect((await getThread(db, USER, 'chat_a'))?.messages).toHaveLength(1)
    await deleteThread(db, USER, 'chat_a')
    expect(await getThread(db, USER, 'chat_a')).toBeNull()
    expect(await db.select().from(schema.chatMessages)).toEqual([])
  })

  it('lets one turn at a time hold a thread, until it lets go or goes quiet', async () => {
    await ensureThread(db, USER, 'chat_a', 'T')
    const t0 = Date.UTC(2026, 9, 9, 10, 0, 0)
    expect(await claimTurn(db, USER, 'chat_a', 'req_1', t0)).toBe(true)
    expect(await claimTurn(db, USER, 'chat_a', 'req_2', t0 + 1000)).toBe(false)
    expect(await keepTurn(db, USER, 'chat_a', 'req_1', t0 + 2000)).toBe('go')
    // Another account can't take it, or stop it.
    expect(await claimTurn(db, OTHER, 'chat_a', 'req_3', t0 + 3000)).toBe(false)
    await requestStop(db, OTHER, 'chat_a', 'req_1')
    expect(await keepTurn(db, USER, 'chat_a', 'req_1', t0 + 3000)).toBe('go')

    await releaseTurn(db, USER, 'chat_a', 'req_1')
    expect(await claimTurn(db, USER, 'chat_a', 'req_2', t0 + 4000)).toBe(true)
    // A turn that stops checking in loses the thread, and learns it.
    expect(await claimTurn(db, USER, 'chat_a', 'req_3', t0 + 4000 + TURN_LEASE_MS + 1000)).toBe(true)
    expect(await keepTurn(db, USER, 'chat_a', 'req_2', t0 + 40_000)).toBe('stop')
  })

  it('stops only the reply the Stop was for', async () => {
    await ensureThread(db, USER, 'chat_a', 'T')
    expect(await claimTurn(db, USER, 'chat_a', 'req_1')).toBe(true)
    await requestStop(db, USER, 'chat_a', 'req_0')
    expect(await keepTurn(db, USER, 'chat_a', 'req_1')).toBe('go')
    await requestStop(db, USER, 'chat_a', 'req_1')
    expect(await keepTurn(db, USER, 'chat_a', 'req_1')).toBe('stop')
  })

  it('lists only threads with something in them', async () => {
    await ensureThread(db, USER, 'chat_empty', 'Never sent')
    await ensureThread(db, USER, 'chat_a', 'Sent')
    await appendMessages(db, USER, 'chat_a', 0, [{ role: 'user', content: text('hi') }])
    expect((await listThreads(db, USER)).map((t) => t.id)).toEqual(['chat_a'])
  })
})
