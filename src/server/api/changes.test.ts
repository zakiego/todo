// The changes feed (GET /api/v1/changes) end to end, minus the Worker: token
// auth, (updatedAt, id) ordering across tasks, projects and deletes, cursor
// paging, the limit bounds, and the tombstones a delete leaves behind.
import { beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { DB } from '@/db'
import { mcpTokens, projects, tasks, user } from '@/db/schema'
import { freshDb } from '@/server/services/test-db'
import { createProject, deleteProject, reorderProjects, updateProject } from '@/server/services/projects'
import { createTask, deleteTask, setStatus } from '@/server/services/tasks'
import { listTags, renameTag } from '@/server/services/tags'
import { SETTLE_MS, decodeCursor, encodeCursor, listChanges, toFeedItem } from '@/server/services/changes'
import { hashToken } from '@/server/mcp/tokens'
import { DEFAULT_BASE_URL, handleChanges } from './changes'

const USER = 'user_test'
const FULL = 'todo_live_full'
const READ = 'todo_live_read'
const BASE = 'https://todo.test'
// Far enough ahead that nothing written in a test is still settling.
const LATER = new Date('2100-01-01T00:00:00Z')

let db: DB
let n = 0

beforeEach(async () => {
  db = freshDb()
  const createdAt = new Date()
  await db.insert(user).values({ id: USER, name: 'Test', email: 'test@example.com', emailVerified: true, createdAt, updatedAt: createdAt })
  await db.insert(mcpTokens).values([
    { id: 'tok_full', token: await hashToken(FULL), userId: USER, label: 'full', createdAt },
    { id: 'tok_read', token: await hashToken(READ), userId: USER, label: 'recall', createdAt, scope: 'changes:read' },
    { id: 'tok_revoked', token: 'todo_live_revoked', userId: USER, label: 'old', createdAt, revoked: true },
    { id: 'tok_odd', token: 'todo_live_odd', userId: USER, label: 'odd', createdAt, scope: 'admin' },
  ])
})

async function get(query = '', opts: { token?: string | null; now?: Date } = {}) {
  const headers = new Headers()
  const token = opts.token === undefined ? READ : opts.token
  if (token) headers.set('authorization', `Bearer ${token}`)
  const res = await handleChanges(new Request(`${BASE}/api/v1/changes${query}`, { headers }), {
    db,
    baseUrl: BASE,
    now: opts.now ?? LATER,
  })
  return { status: res.status, body: (await res.json()) as any }
}

const at = (iso: string) => new Date(iso)

// The records behind the feed, before they become Recall events.
const records = async (cursor: string | null = null) =>
  (await listChanges(db, USER, { cursor, baseUrl: BASE, now: LATER })).items as any[]

async function stampTask(id: string, iso: string) {
  await db.update(tasks).set({ updatedAt: at(iso) }).where(eq(tasks.id, id))
}
async function stampProject(id: string, iso: string) {
  await db.update(projects).set({ updatedAt: at(iso) }).where(eq(projects.id, id))
}
const newTask = (title: string, extra: Record<string, unknown> = {}) =>
  createTask(db, USER, { title, projectId: null, ...extra }, { id: `task_${String(++n).padStart(3, '0')}` })

describe('auth', () => {
  it('turns away a request with no key', async () => {
    const res = await get('', { token: null })
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'Unauthorized: missing or invalid API key' })
  })

  it('turns away an unknown, revoked, unprefixed or unknown-scope key', async () => {
    for (const token of ['todo_live_nope', 'todo_live_revoked', 'full', 'todo_live_odd']) {
      expect((await get('', { token })).status).toBe(401)
    }
  })

  it("doesn't take the stored hash as a key", async () => {
    expect((await get('', { token: await hashToken(READ) })).status).toBe(401)
  })

  it('takes a changes:read key and a full-access key', async () => {
    expect((await get('', { token: READ })).status).toBe(200)
    expect((await get('', { token: FULL })).status).toBe(200)
  })

  it("only shows the key owner's rows", async () => {
    await createTask(db, 'user_other', { title: 'Not mine', projectId: null })
    await createProject(db, 'user_other', { name: 'Theirs' })
    const res = await get()
    expect(res.body.items).toEqual([])
  })

  it('reports the token it accepted', async () => {
    const seen: string[] = []
    const req = new Request(`${BASE}/api/v1/changes`, { headers: { authorization: `Bearer ${READ}` } })
    await handleChanges(req, { db, baseUrl: BASE, now: LATER, onAuthenticated: (t) => seen.push(t.scope) })
    expect(seen).toEqual(['changes:read'])
  })
})

describe('items', () => {
  it('describes a task and a project', async () => {
    const project = await createProject(db, USER, { name: 'Work' })
    const task = await newTask('Ship the feed', { projectId: project.id, dueDate: '2026-11-12', tags: ['recall', 'api'] })
    await setStatus(db, USER, task.id, 'done')
    await stampProject(project.id, '2026-11-10T01:00:00Z')
    await stampTask(task.id, '2026-11-10T02:00:00Z')

    const items = await records()
    expect(items).toHaveLength(2)
    expect(items[0]).toEqual({
      kind: 'project',
      id: project.id,
      updatedAt: '2026-11-10T01:00:00.000Z',
      url: `${BASE}/app/projects/${project.id}`,
      deleted: false,
      data: { name: 'Work', status: 'active', completedAt: null, createdAt: expect.stringMatching(/Z$/) },
    })
    const item = items[1]
    expect(item).toMatchObject({
      kind: 'task',
      id: task.id,
      updatedAt: '2026-11-10T02:00:00.000Z',
      url: `${BASE}/app?task=${task.id}`,
      deleted: false,
    })
    expect(item.data).toMatchObject({
      title: 'Ship the feed',
      status: 'done',
      projectId: project.id,
      projectName: 'Work',
      dueDate: '2026-11-12',
      tags: ['api', 'recall'],
      notes: null,
    })
    expect(item.data.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })

  it('shows an archived project as archived, and notes as written', async () => {
    const project = await createProject(db, USER, { name: 'Old' })
    await updateProject(db, USER, { id: project.id, archived: true })
    await newTask('Inbox task', { notes: 'Some detail' })
    const byKind = Object.fromEntries((await records()).map((i: any) => [i.kind, i.data]))
    expect(byKind.project.status).toBe('archived')
    expect(byKind.task).toMatchObject({ notes: 'Some detail', projectId: null, projectName: null, completedAt: null })
  })

  it('links with the base URL it was given, without a doubled slash', async () => {
    await newTask('One')
    const req = new Request(`${BASE}/api/v1/changes`, { headers: { authorization: `Bearer ${READ}` } })
    const res = await handleChanges(req, { db, baseUrl: `${DEFAULT_BASE_URL}/`, now: LATER })
    const body = (await res.json()) as any
    expect(body.items[0].url).toBe(`${DEFAULT_BASE_URL}/app?task=task_${String(n).padStart(3, '0')}`)
  })
})

describe('recall events', () => {
  const NOTE = 'Tasks finished and projects started or archived in Todo, the to-do app.'
  const task = (data: Record<string, unknown>, deleted = false) => ({
    kind: 'task' as const,
    id: 'task_1',
    updatedAt: '2026-11-10T05:00:00.000Z',
    url: `${BASE}/app?task=task_1`,
    deleted,
    data: deleted
      ? {}
      : { title: 'Ship it', status: 'done', projectId: 'p1', projectName: 'Work', dueDate: null, completedAt: '2026-11-10T02:00:00.000Z', tags: ['api', 'recall'], notes: 'secret detail', ...data },
  })
  const project = (status: string) => ({
    kind: 'project' as const,
    id: 'proj_1',
    updatedAt: '2026-11-12T05:00:00.000Z',
    url: `${BASE}/app/projects/proj_1`,
    deleted: false,
    data: { name: 'Work', status, completedAt: null, createdAt: '2026-11-01T03:00:00.000Z' },
  })

  it('puts a finished task in the day digest at its completion time, without its notes', () => {
    expect(toFeedItem(task({}) as any)).toEqual({
      kind: 'event',
      id: 'task_1',
      updatedAt: '2026-11-10T05:00:00.000Z',
      url: `${BASE}/app?task=task_1`,
      deleted: false,
      data: {
        group: 'activity',
        title: 'Todo',
        note: NOTE,
        at: '2026-11-10T02:00:00.000Z',
        text: `Finished "Ship it" in Work. Tags: api, recall. ${BASE}/app?task=task_1`,
      },
    })
    expect(toFeedItem(task({ projectName: null, tags: [] }) as any).data).toMatchObject({
      text: `Finished "Ship it". ${BASE}/app?task=task_1`,
    })
  })

  it("takes the line back for a task that isn't done, or is deleted", () => {
    for (const r of [task({ status: 'open', completedAt: null }), task({ status: 'cancelled', completedAt: null }), task({}, true)])
      expect(toFeedItem(r as any)).toMatchObject({ kind: 'event', id: 'task_1', deleted: true, data: {} })
  })

  it('dates a started project at its creation and an archived one at its change', () => {
    expect(toFeedItem(project('active') as any).data).toMatchObject({
      at: '2026-11-01T03:00:00.000Z',
      text: `Started project "Work". ${BASE}/app/projects/proj_1`,
    })
    expect(toFeedItem(project('archived') as any).data).toMatchObject({
      at: '2026-11-12T05:00:00.000Z',
      text: `Archived project "Work". ${BASE}/app/projects/proj_1`,
    })
  })

  it('serves only events', async () => {
    const p = await createProject(db, USER, { name: 'Work' })
    const done = await newTask('Done one', { projectId: p.id })
    await setStatus(db, USER, done.id, 'done')
    await newTask('Still open')
    const { body } = await get()
    expect(body.items.map((i: any) => i.kind)).toEqual(['event', 'event', 'event'])
    expect(body.items.filter((i: any) => !i.deleted).map((i: any) => i.data.text.split('.')[0]).sort()).toEqual([
      'Finished "Done one" in Work',
      'Started project "Work"',
    ])
  })
})

describe('ordering', () => {
  it('merges tasks and projects by (updatedAt, id)', async () => {
    const a = await newTask('A')
    const b = await newTask('B')
    const p = await createProject(db, USER, { name: 'P' })
    const c = await newTask('C')
    await stampTask(a.id, '2026-11-10T03:00:00Z')
    await stampTask(b.id, '2026-11-10T01:00:00Z')
    await stampProject(p.id, '2026-11-10T02:00:00Z')
    // Same second as A: the id breaks the tie.
    await stampTask(c.id, '2026-11-10T03:00:00Z')

    const { body } = await get()
    expect(body.items.map((i: any) => i.id)).toEqual([b.id, p.id, a.id, c.id])
  })

  it('holds back rows from the last few seconds until a later poll', async () => {
    const t = await newTask('Fresh')
    await stampTask(t.id, '2026-11-10T10:00:00Z')
    const now = new Date(at('2026-11-10T10:00:00Z').getTime() + SETTLE_MS - 1)
    expect((await get('', { now })).body.items).toEqual([])
    const later = new Date(at('2026-11-10T10:00:00Z').getTime() + SETTLE_MS + 1000)
    expect((await get('', { now: later })).body.items.map((i: any) => i.id)).toEqual([t.id])
  })
})

describe('paging', () => {
  it('walks every change once across pages', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const t = await newTask(`T${i}`)
      // Two to a second, so a page boundary lands inside a second.
      await stampTask(t.id, `2026-11-10T00:00:0${Math.floor(i / 2)}Z`)
      ids.push(t.id)
    }
    const p = await createProject(db, USER, { name: 'Last' })
    await stampProject(p.id, '2026-11-10T00:00:09Z')

    const seen: string[] = []
    const pages: boolean[] = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const { body }: { body: any } = await get(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      seen.push(...body.items.map((x: any) => x.id))
      pages.push(body.hasMore)
      cursor = body.nextCursor
      if (!body.hasMore) break
    }
    expect(seen).toEqual([...ids, p.id])
    expect(pages).toEqual([true, true, false])
  })

  it('encodes the last item into nextCursor', async () => {
    const t = await newTask('Only')
    await stampTask(t.id, '2026-11-10T00:00:00Z')
    const { body } = await get()
    expect(body.nextCursor).toBe(encodeCursor('2026-11-10T00:00:00.000Z', t.id))
    expect(decodeCursor(body.nextCursor)).toEqual({ at: at('2026-11-10T00:00:00Z'), id: t.id })
    expect(body.hasMore).toBe(false)
  })

  it('picks up a change made after the last poll', async () => {
    const t = await newTask('First')
    await stampTask(t.id, '2026-11-10T00:00:00Z')
    const first = await get()
    await setStatus(db, USER, t.id, 'done')
    await stampTask(t.id, '2026-11-10T05:00:00Z')
    const next = await get(`?cursor=${first.body.nextCursor}`)
    expect(next.body.items.map((i: any) => [i.id, i.deleted])).toEqual([[t.id, false]])
    expect(next.body.items[0].data.text).toBe(`Finished "First". ${BASE}/app?task=${t.id}`)
  })

  it('echoes the cursor back when nothing is new', async () => {
    const t = await newTask('Only')
    await stampTask(t.id, '2026-11-10T00:00:00Z')
    const { body } = await get()
    const again = await get(`?cursor=${body.nextCursor}`)
    expect(again.body).toEqual({ items: [], nextCursor: body.nextCursor, hasMore: false })
  })

  it('answers null with no cursor and nothing to show', async () => {
    expect((await get()).body).toEqual({ items: [], nextCursor: null, hasMore: false })
  })

  it('turns away a cursor it did not hand out', async () => {
    const junk = [
      'not a cursor',
      '!!!',
      Buffer.from('no-bar').toString('base64url'),
      Buffer.from('yesterday|task_1').toString('base64url'),
      Buffer.from('2026-11-10T00:00:00.000Z|').toString('base64url'),
    ]
    for (const c of junk) {
      const res = await get(`?cursor=${encodeURIComponent(c)}`)
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'Invalid cursor' })
    }
  })
})

describe('limit', () => {
  it('turns away a limit outside 1 to 200', async () => {
    for (const limit of ['0', '201', '-1', '1.5', 'abc', '', '99999']) {
      const res = await get(`?limit=${limit}`)
      expect(res.status, `limit=${limit}`).toBe(400)
      expect(res.body.error).toMatch(/limit/)
    }
  })

  it('takes 1 and 200, and defaults to 100', async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({
      id: `task_bulk_${String(i).padStart(3, '0')}`,
      userId: USER,
      title: `Bulk ${i}`,
      createdAt: at('2026-11-01T00:00:00Z'),
      updatedAt: at('2026-11-01T00:00:00Z'),
    }))
    for (let i = 0; i < rows.length; i += 10) await db.insert(tasks).values(rows.slice(i, i + 10))

    const one = await get('?limit=1')
    expect([one.status, one.body.items.length, one.body.hasMore]).toEqual([200, 1, true])
    const max = await get('?limit=200')
    expect([max.status, max.body.items.length, max.body.hasMore]).toEqual([200, 200, true])
    const dflt = await get()
    expect([dflt.status, dflt.body.items.length, dflt.body.hasMore]).toEqual([200, 100, true])
  })
})

describe('deletes', () => {
  it('reports a deleted task with deleted: true and no data', async () => {
    const t = await newTask('Gone soon')
    await stampTask(t.id, '2026-11-10T00:00:00Z')
    const before = await get()
    await deleteTask(db, USER, t.id)

    const { body } = await get(`?cursor=${before.body.nextCursor}`)
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      kind: 'event',
      id: t.id,
      url: `${BASE}/app?task=${t.id}`,
      deleted: true,
      data: {},
    })
  })

  it('reports every task a cascade delete took', async () => {
    const parent = await newTask('Parent')
    const child = await newTask('Child', { parentId: parent.id })
    const grandchild = await newTask('Grandchild', { parentId: child.id })
    await deleteTask(db, USER, parent.id, { deleteChildren: true })
    const { body } = await get()
    expect(body.items.filter((i: any) => i.deleted).map((i: any) => i.id).sort()).toEqual(
      [parent.id, child.id, grandchild.id].sort(),
    )
    expect(body.items.every((i: any) => i.deleted)).toBe(true)
  })

  it("reports a deleted project, and its tasks moving to the Inbox", async () => {
    const p = await createProject(db, USER, { name: 'Doomed' })
    const t = await newTask('Survivor', { projectId: p.id })
    await stampProject(p.id, '2026-11-01T00:00:00Z')
    await stampTask(t.id, '2026-11-01T00:00:00Z')
    const before = await get()

    await deleteProject(db, USER, p.id)
    const items = await records(before.body.nextCursor)
    const project = items.find((i: any) => i.kind === 'project')
    expect(project).toMatchObject({ id: p.id, deleted: true, data: {}, url: `${BASE}/app/projects/${p.id}` })
    const task = items.find((i: any) => i.kind === 'task')
    expect(task).toMatchObject({ id: t.id, deleted: false, data: { projectId: null, projectName: null } })
  })

  it("doesn't leave a tombstone for another user's row", async () => {
    const theirs = await createTask(db, 'user_other', { title: 'Theirs', projectId: null })
    await deleteTask(db, USER, theirs.id)
    expect((await get()).body.items).toEqual([])
  })
})

describe('updated_at on write paths', () => {
  it('moves a project forward on an edit but not on a reorder', async () => {
    const p = await createProject(db, USER, { name: 'Edited' })
    await stampProject(p.id, '2026-01-01T00:00:00Z')
    await reorderProjects(db, USER, [p.id])
    const [still] = await db.select().from(projects).where(eq(projects.id, p.id))
    expect(still.updatedAt.toISOString()).toBe('2026-01-01T00:00:00.000Z')

    await updateProject(db, USER, { id: p.id, name: 'Renamed' })
    const [moved] = await db.select().from(projects).where(eq(projects.id, p.id))
    expect(moved.updatedAt.getTime()).toBeGreaterThan(at('2026-01-01T00:00:00Z').getTime())
  })

  it('moves a task forward when one of its tags is renamed', async () => {
    const t = await newTask('Tagged', { tags: ['old'] })
    const other = await newTask('Untagged')
    await stampTask(t.id, '2026-01-01T00:00:00Z')
    await stampTask(other.id, '2026-01-01T00:00:00Z')
    await renameTag(db, USER, 'old', 'new')

    const rows = await db.select().from(tasks).where(and(eq(tasks.userId, USER)))
    const stamp = Object.fromEntries(rows.map((r) => [r.id, r.updatedAt.toISOString()]))
    expect(stamp[other.id]).toBe('2026-01-01T00:00:00.000Z')
    expect(stamp[t.id]).not.toBe('2026-01-01T00:00:00.000Z')
    expect((await listTags(db, USER)).map((x) => x.name)).toEqual(['new'])
  })

  it("brings a project's tasks back through the feed when it's renamed, sub-tasks included", async () => {
    const p = await createProject(db, USER, { name: 'Work' })
    const other = await createProject(db, USER, { name: 'Home' })
    const parent = await newTask('Parent', { projectId: p.id })
    const child = await newTask('Child', { parentId: parent.id })
    const finished = await newTask('Finished', { projectId: p.id })
    await setStatus(db, USER, finished.id, 'done')
    const elsewhere = await newTask('Elsewhere', { projectId: other.id })
    const inbox = await newTask('Inbox')
    for (const t of [parent, child, finished, elsewhere, inbox]) await stampTask(t.id, '2026-01-01T00:00:00Z')
    for (const x of [p, other]) await stampProject(x.id, '2026-01-01T00:00:00Z')
    const before = await get()

    await updateProject(db, USER, { id: p.id, name: 'Client work' })
    const items = await records(before.body.nextCursor)
    const taskItems = items.filter((i: any) => i.kind === 'task')
    expect(taskItems.map((i: any) => i.id).sort()).toEqual([parent.id, child.id, finished.id].sort())
    expect(taskItems.map((i: any) => i.data.projectName)).toEqual(['Client work', 'Client work', 'Client work'])
    const projectItems = items.filter((i: any) => i.kind === 'project')
    expect(projectItems.map((i: any) => [i.id, i.data.name])).toEqual([[p.id, 'Client work']])
  })

  it("leaves a project's tasks alone on an edit that keeps its name", async () => {
    const p = await createProject(db, USER, { name: 'Work' })
    const home = await createProject(db, USER, { name: 'Home' })
    const t = await newTask('In it', { projectId: p.id })
    await stampTask(t.id, '2026-01-01T00:00:00Z')
    await stampProject(p.id, '2026-01-01T00:00:00Z')

    // The edit dialog sends the name on every save, changed or not.
    await updateProject(db, USER, { id: p.id, name: 'Work', color: 'rose', icon: 'emoji:🎯' })
    await updateProject(db, USER, { id: p.id, archived: true })
    await updateProject(db, USER, { id: p.id, archived: false, parentId: home.id })

    const [task] = await db.select().from(tasks).where(eq(tasks.id, t.id))
    expect(task.updatedAt.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    const [project] = await db.select().from(projects).where(eq(projects.id, p.id))
    expect(project.updatedAt.getTime()).toBeGreaterThan(at('2026-01-01T00:00:00Z').getTime())
  })
})
