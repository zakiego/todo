import { describe, expect, it } from 'vitest'
import { user } from '@/db/schema'
import { lookupToken } from '../mcp/tokens'
import { createToken, listTokens, revokeToken } from './tokens'
import { freshDb } from './test-db'

async function seed() {
  const db = freshDb()
  await db.insert(user).values([
    { id: 'u1', name: 'U', email: 'u@example.com', createdAt: new Date(0), updatedAt: new Date(0) },
    { id: 'u2', name: 'V', email: 'v@example.com', createdAt: new Date(0), updatedAt: new Date(0) },
  ])
  return db
}

describe('personal tokens', () => {
  it('makes a token that signs in, shows it once and stores only its hash', async () => {
    const db = await seed()
    const { token, row } = await createToken(db, 'u1', { label: ' Desktop app ' })
    expect(token).toMatch(/^todo_live_[A-Za-z0-9_-]{32}$/)
    expect(row).toMatchObject({ label: 'Desktop app', scope: 'full', lastUsedAt: null })
    expect(await lookupToken(db, token)).toMatchObject({ userId: 'u1', tokenId: row.id, scope: 'full' })
    const list = await listTokens(db, 'u1')
    expect(list).toEqual([row])
    expect(JSON.stringify(list)).not.toContain(token)
  })

  it('makes a changes:read token for Recall', async () => {
    const db = await seed()
    const { token } = await createToken(db, 'u1', { label: 'Recall', scope: 'changes:read' })
    expect((await lookupToken(db, token))?.scope).toBe('changes:read')
  })

  it('wants a name', async () => {
    const db = await seed()
    await expect(createToken(db, 'u1', { label: '  ' })).rejects.toThrow()
  })

  it('revokes a token so it stops working, and only the owner can', async () => {
    const db = await seed()
    const { token, row } = await createToken(db, 'u1', { label: 'Laptop' })
    await expect(revokeToken(db, 'u2', row.id)).rejects.toThrow('Token not found')
    expect(await lookupToken(db, token)).not.toBeNull()
    await revokeToken(db, 'u1', row.id)
    expect(await lookupToken(db, token)).toBeNull()
    expect(await listTokens(db, 'u1')).toEqual([])
  })

  it("lists only the account's own tokens, newest first", async () => {
    const db = await seed()
    await createToken(db, 'u2', { label: 'Theirs' })
    const first = await createToken(db, 'u1', { label: 'First' })
    await new Promise((r) => setTimeout(r, 1100))
    const second = await createToken(db, 'u1', { label: 'Second' })
    expect((await listTokens(db, 'u1')).map((t) => t.id)).toEqual([second.row.id, first.row.id])
  })
})
