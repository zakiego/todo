// Personal tokens: how they're stored (as a SHA-256 hash) and how a request's
// key is read and looked up.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import { mcpTokens, user } from '@/db/schema'
import { freshDb } from '@/server/services/test-db'
import { extractToken, hashToken, isPersonalToken, lookupToken } from './tokens'

const USER = 'user_test'
const FULL = 'todo_live_test_full'
const LEGACY = 'todo_live_test_legacy'
// Minted while the app was called Oslo.
const OSLO = 'oslo_live_test_old_name'

let db: DB

beforeEach(async () => {
  db = freshDb()
  const createdAt = new Date()
  await db.insert(user).values({ id: USER, name: 'Test', email: 'test@example.com', emailVerified: true, createdAt, updatedAt: createdAt })
  await db.insert(mcpTokens).values([
    { id: 'tok_full', token: await hashToken(FULL), userId: USER, label: 'full', createdAt },
    { id: 'tok_legacy', token: LEGACY, userId: USER, label: 'legacy', createdAt, scope: 'changes:read' },
    { id: 'tok_revoked', token: await hashToken('todo_live_test_revoked'), userId: USER, label: 'old', createdAt, revoked: true },
    { id: 'tok_odd', token: await hashToken('todo_live_test_odd'), userId: USER, label: 'odd', createdAt, scope: 'admin' },
    { id: 'tok_oslo', token: await hashToken(OSLO), userId: USER, label: 'oslo', createdAt },
  ])
})

describe('hashToken', () => {
  it('is the lowercase sha-256 hex of the utf-8 token, like node:crypto', async () => {
    for (const token of ['todo_live_test_full', 'todo_live_tëst_ключ']) {
      const hash = await hashToken(token)
      expect(hash).toMatch(/^[0-9a-f]{64}$/)
      expect(hash).toBe(createHash('sha256').update(token, 'utf8').digest('hex'))
    }
  })
})

describe('lookupToken', () => {
  it('finds a token stored as its hash', async () => {
    expect(await lookupToken(db, FULL)).toEqual({ userId: USER, tokenId: 'tok_full', label: 'full', scope: 'full' })
  })

  it('still finds a legacy row that holds the plaintext token', async () => {
    expect(await lookupToken(db, LEGACY)).toEqual({
      userId: USER,
      tokenId: 'tok_legacy',
      label: 'legacy',
      scope: 'changes:read',
    })
  })

  it('still finds a token minted with the old oslo_live_ prefix', async () => {
    expect(await lookupToken(db, OSLO)).toEqual({ userId: USER, tokenId: 'tok_oslo', label: 'oslo', scope: 'full' })
  })

  it('turns away the stored hash, a revoked row, an unknown scope, an unknown token and null', async () => {
    expect(await lookupToken(db, await hashToken(FULL))).toBeNull()
    expect(await lookupToken(db, 'todo_live_test_revoked')).toBeNull()
    expect(await lookupToken(db, 'todo_live_test_odd')).toBeNull()
    expect(await lookupToken(db, 'todo_live_test_nope')).toBeNull()
    expect(await lookupToken(db, null)).toBeNull()
  })
})

describe('extractToken', () => {
  const req = (headers: Record<string, string> = {}, path = '/api/mcp') =>
    new Request(`https://todo.test${path}`, { headers })

  it('reads Authorization: Bearer and X-API-Key, preferring the bearer header', () => {
    expect(extractToken(req({ authorization: 'Bearer todo_live_a' }))).toBe('todo_live_a')
    expect(extractToken(req({ 'x-api-key': 'todo_live_b' }))).toBe('todo_live_b')
    expect(extractToken(req({ authorization: 'Bearer todo_live_a', 'x-api-key': 'todo_live_b' }))).toBe('todo_live_a')
  })

  it('ignores a token in the query string', () => {
    expect(extractToken(req({}, '/api/mcp?token=todo_live_x'))).toBeNull()
  })
})

describe('isPersonalToken', () => {
  it('takes both the current and the old prefix, and nothing else', () => {
    expect(isPersonalToken('todo_live_x')).toBe(true)
    expect(isPersonalToken('oslo_live_x')).toBe(true)
    expect(isPersonalToken('eyJhbGciOi.oauth')).toBe(false)
    expect(isPersonalToken(null)).toBe(false)
  })
})
