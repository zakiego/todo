// The REST API under /api/v1 end to end, minus the Worker: token auth and
// scope, routing (methods, path parameters, a literal path over a parameter),
// how query strings and bodies reach the tools, and the error statuses.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import { mcpTokens, user } from '@/db/schema'
import { hashToken } from '@/server/mcp/tokens'
import { freshDb } from '@/server/services/test-db'
import { TOOLS_BY_NAME } from '@/server/mcp/tools'
import { ENDPOINTS, handleV1 } from './v1'

const USER = 'user_test'
const FULL = 'todo_live_full'
const READ = 'todo_live_read'
const BASE = 'https://todo.test/api/v1/'

let db: DB
beforeEach(async () => {
  db = freshDb()
  const createdAt = new Date()
  await db.insert(user).values({ id: USER, name: 'Test', email: 'test@example.com', emailVerified: true, createdAt, updatedAt: createdAt })
  await db.insert(mcpTokens).values([
    { id: 'tok_full', token: await hashToken(FULL), userId: USER, label: 'full', createdAt },
    { id: 'tok_read', token: await hashToken(READ), userId: USER, label: 'recall', createdAt, scope: 'changes:read' },
  ])
})

async function call(method: string, path: string, body?: unknown, token: string | null = FULL) {
  const headers = new Headers()
  if (token) headers.set('authorization', `Bearer ${token}`)
  const init: RequestInit = { method, headers }
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body)
  const url = new URL(path, BASE)
  const res = await handleV1(new Request(url, init), url.pathname.replace('/api/v1/', ''), {
    db,
    d1: undefined as never,
  })
  return { status: res.status, headers: res.headers, body: (await res.json()) as any }
}

describe('auth', () => {
  it('needs a full token', async () => {
    expect((await call('GET', 'timer', undefined, null)).status).toBe(401)
    expect((await call('GET', 'timer', undefined, 'todo_live_nope')).status).toBe(401)
    expect(await call('GET', 'timer', undefined, READ)).toMatchObject({ status: 403 })
    expect(await call('GET', 'timer')).toMatchObject({ status: 200, body: { timer: null } })
  })
})

describe('routing', () => {
  it('maps every endpoint onto a real tool', () => {
    for (const e of ENDPOINTS) expect(TOOLS_BY_NAME.has(e.tool), e.tool).toBe(true)
  })

  it('lists the endpoints at its root', async () => {
    const { status, body } = await call('GET', '')
    expect(status).toBe(200)
    expect(body.endpoints).toEqual(expect.arrayContaining([{ method: 'POST', path: '/api/v1/timer', summary: expect.any(String) }]))
  })

  it('answers 404 for an unknown path and 405 with Allow for a wrong method', async () => {
    expect((await call('GET', 'nope')).status).toBe(404)
    const wrong = await call('PUT', 'timer')
    expect(wrong.status).toBe(405)
    expect(wrong.headers.get('allow')).toBe('GET, POST')
    // `timer/runs` is the history, not an action called "runs".
    const runs = await call('POST', 'timer/runs')
    expect(runs.status).toBe(405)
    expect(runs.headers.get('allow')).toBe('GET')
  })
})

describe('the timer', () => {
  it('starts, acts and lists its runs', async () => {
    const started = await call('POST', 'timer', { minutes: 5, label: 'Tea' })
    expect(started).toMatchObject({ status: 200, body: { timer: { label: 'Tea', seconds: 300, status: 'running' } } })
    expect(await call('POST', 'timer/pause')).toMatchObject({ body: { timer: { status: 'paused' } } })
    expect(await call('POST', 'timer/add-minute')).toMatchObject({ body: { timer: { seconds: 360 } } })
    expect(await call('POST', 'timer/cancel')).toMatchObject({ status: 200, body: { timer: null } })
    expect(await call('GET', 'timer/runs?limit=5')).toMatchObject({ status: 200, body: { count: 0, runs: [] } })
  })

  it('answers 400 with the reason for bad input', async () => {
    expect(await call('POST', 'timer', {})).toMatchObject({ status: 400, body: { error: expect.stringMatching(/at least 1 second/) } })
    expect(await call('POST', 'timer', '{oops')).toMatchObject({ status: 400, body: { error: expect.stringMatching(/Invalid JSON/) } })
    expect(await call('POST', 'timer', '[1]')).toMatchObject({ status: 400 })
    expect(await call('POST', 'timer/nap')).toMatchObject({ status: 400 })
    expect(await call('POST', 'timer/pause')).toMatchObject({ status: 400, body: { error: 'No timer is set.' } })
    expect(await call('GET', 'timer/runs?bogus=1')).toMatchObject({ status: 400 })
  })
})

describe('focus and the pads', () => {
  it('starts a stopwatch, stops it, edits and deletes the record', async () => {
    const started = await call('POST', 'focus', { mode: 'stopwatch', label: 'Inbox zero' })
    expect(started).toMatchObject({ status: 200, body: { session: { mode: 'stopwatch' } } })
    const id = started.body.session.id as string
    expect(await call('GET', 'focus')).toMatchObject({ body: { session: { id } } })
    expect(await call('POST', 'focus/stop')).toMatchObject({ body: { session: { id, status: 'completed' } } })
    expect(await call('GET', 'focus/sessions')).toMatchObject({ body: { count: 1 } })
    expect(await call('GET', 'focus/stats?groupBy=task')).toMatchObject({ body: { groupBy: 'task' } })
    expect(await call('PATCH', `focus/sessions/${id}`, { notes: 'done' })).toMatchObject({ body: { session: { notes: 'done' } } })
    expect(await call('DELETE', `focus/sessions/${id}`)).toMatchObject({ status: 200, body: { deleted: true } })
    expect(await call('DELETE', `focus/sessions/${id}`)).toMatchObject({ status: 404 })
  })

  it('reads and writes both pads', async () => {
    expect(await call('PATCH', 'scratchpad', { text: 'one' })).toMatchObject({ body: { text: 'one' } })
    expect(await call('PATCH', 'todo-pad', { append: '- [ ] two' })).toMatchObject({ body: { text: '- [ ] two' } })
    expect(await call('GET', 'scratchpad')).toMatchObject({ body: { text: 'one' } })
    expect(await call('GET', 'todo-pad')).toMatchObject({ body: { text: '- [ ] two' } })
  })
})

describe('account endpoints', () => {
  it('lists, makes and revokes personal tokens', async () => {
    const list = await call('GET', 'tokens')
    expect(list.status).toBe(200)
    expect(list.body.map((t: { label: string }) => t.label).sort()).toEqual(['full', 'recall'])
    const made = await call('POST', 'tokens', { label: 'Desktop app' })
    expect(made.status).toBe(201)
    expect(made.body.token).toMatch(/^todo_live_/)
    expect((await call('GET', 'timer', undefined, made.body.token)).status).toBe(200)
    expect((await call('DELETE', `tokens/${made.body.row.id}`)).status).toBe(200)
    expect((await call('GET', 'timer', undefined, made.body.token)).status).toBe(401)
  })

  it("won't revoke the token the request signed in with, or make one without a name", async () => {
    expect((await call('DELETE', 'tokens/tok_full')).status).toBe(400)
    expect((await call('POST', 'tokens', { label: '' })).status).toBe(400)
  })

  it('needs a full token', async () => {
    expect((await call('GET', 'tokens', undefined, READ)).status).toBe(403)
    expect((await call('GET', 'chat/threads', undefined, READ)).status).toBe(403)
  })

  it("lists the assistant's conversations", async () => {
    expect(await call('GET', 'chat/threads')).toMatchObject({ status: 200, body: { enabled: false, threads: [] } })
    expect((await call('GET', 'chat/threads/nope')).status).toBe(404)
  })
})
