// Service-layer tests for sub-projects: the parent checks that keep the project
// hierarchy a tree, and what a delete does to a project's children and tasks.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DB } from '@/db'
import { createRecurring, listRecurring } from './recurring'
import { createTask, listTasks } from './tasks'
import { freshDb } from './test-db'
import * as svc from './projects'

const USER = 'user_test'

let db: DB
beforeEach(() => {
  db = freshDb()
})

const newProject = (name: string, parentId?: string | null) => svc.createProject(db, USER, { name, parentId })

describe('nesting', () => {
  it('creates a sub-project under a parent', async () => {
    const work = await newProject('Work')
    const client = await newProject('Client', work.id)

    expect(client.parentId).toBe(work.id)
    expect(work.parentId).toBeNull()
    expect((await svc.getProject(db, USER, client.id))?.parentId).toBe(work.id)
  })

  it('rejects a parent that does not exist', async () => {
    await expect(newProject('Orphan', 'proj_missing')).rejects.toThrow('Project not found: proj_missing')
    await expect(newProject('Orphan', '')).rejects.toThrow('Project not found')
  })

  it("rejects another user's project as the parent", async () => {
    const theirs = await svc.createProject(db, 'user_other', { name: 'Theirs' })
    await expect(newProject('Mine', theirs.id)).rejects.toThrow(`Project not found: ${theirs.id}`)
  })

  it('moves a project under another and back to the top level', async () => {
    const work = await newProject('Work')
    const home = await newProject('Home')

    const moved = await svc.updateProject(db, USER, { id: home.id, parentId: work.id })
    expect(moved.parentId).toBe(work.id)

    const unnested = await svc.updateProject(db, USER, { id: home.id, parentId: null })
    expect(unnested.parentId).toBeNull()
  })

  it('leaves the parent alone when an update does not mention it', async () => {
    const work = await newProject('Work')
    const client = await newProject('Client', work.id)

    const renamed = await svc.updateProject(db, USER, { id: client.id, name: 'Clients' })
    expect(renamed.parentId).toBe(work.id)
  })

  it('rejects nesting a project under itself or one of its own sub-projects', async () => {
    const work = await newProject('Work')
    const clients = await newProject('Clients', work.id)
    const acme = await newProject('Acme', clients.id)

    await expect(svc.updateProject(db, USER, { id: work.id, parentId: work.id })).rejects.toThrow('own parent')
    await expect(svc.updateProject(db, USER, { id: work.id, parentId: clients.id })).rejects.toThrow(
      'one of its own sub-projects',
    )
    await expect(svc.updateProject(db, USER, { id: work.id, parentId: acme.id })).rejects.toThrow(
      'one of its own sub-projects',
    )
    // Nothing moved.
    expect((await svc.getProject(db, USER, work.id))?.parentId).toBeNull()
  })

  it('allows deep nesting', async () => {
    let parentId: string | null = null
    for (const name of ['L1', 'L2', 'L3', 'L4', 'L5']) parentId = (await newProject(name, parentId)).id
    const all = await svc.listProjects(db, USER)

    expect(all).toHaveLength(5)
    expect(all.filter((p) => p.parentId === null).map((p) => p.name)).toEqual(['L1'])
    expect(all.find((p) => p.name === 'L5')?.parentId).toBe(all.find((p) => p.name === 'L4')?.id)
  })

  it("counts only a project's own open tasks in activeCount", async () => {
    const work = await newProject('Work')
    const client = await newProject('Client', work.id)
    await createTask(db, USER, { title: 'Own', projectId: work.id })
    await createTask(db, USER, { title: 'Nested', projectId: client.id })

    const counts = new Map((await svc.listProjects(db, USER)).map((p) => [p.name, p.activeCount]))
    expect(counts.get('Work')).toBe(1)
    expect(counts.get('Client')).toBe(1)
  })
})

describe('delete', () => {
  it("moves a deleted project's sub-projects up a level and its tasks to the Inbox", async () => {
    const work = await newProject('Work')
    const clients = await newProject('Clients', work.id)
    const acme = await newProject('Acme', clients.id)
    await newProject('Beta', clients.id)
    const task = await createTask(db, USER, { title: 'Invoice', projectId: clients.id })
    const acmeTask = await createTask(db, USER, { title: 'Kickoff', projectId: acme.id })
    await createRecurring(db, USER, {
      title: 'Weekly sync',
      projectId: clients.id,
      recurrence: { frequency: 'weekly', interval: 1, startDate: '2026-09-21' },
    })

    await svc.deleteProject(db, USER, clients.id)

    const byName = new Map((await svc.listProjects(db, USER)).map((p) => [p.name, p]))
    expect(byName.has('Clients')).toBe(false)
    expect(byName.get('Acme')?.parentId).toBe(work.id)
    expect(byName.get('Beta')?.parentId).toBe(work.id)
    expect(byName.get('Work')?.parentId).toBeNull()
    const tasks = new Map((await listTasks(db, USER)).map((t) => [t.id, t]))
    expect(tasks.get(task.id)?.projectId).toBeNull()
    // A sub-project's tasks stay where they are.
    expect(tasks.get(acmeTask.id)?.projectId).toBe(acme.id)
    expect((await listRecurring(db, USER))[0]?.projectId).toBeNull()
  })

  it("moves a top-level project's sub-projects to the top level", async () => {
    const work = await newProject('Work')
    const client = await newProject('Client', work.id)

    await svc.deleteProject(db, USER, work.id)

    expect((await svc.getProject(db, USER, client.id))?.parentId).toBeNull()
  })
})

describe('listing tasks with sub-projects', () => {
  it("matches a project's whole subtree only when asked to", async () => {
    const work = await newProject('Work')
    const clients = await newProject('Clients', work.id)
    const acme = await newProject('Acme', clients.id)
    const home = await newProject('Home')
    await createTask(db, USER, { title: 'Own', projectId: work.id })
    await createTask(db, USER, { title: 'Child', projectId: clients.id })
    await createTask(db, USER, { title: 'Grandchild', projectId: acme.id })
    await createTask(db, USER, { title: 'Elsewhere', projectId: home.id })
    await createTask(db, USER, { title: 'Inbox', projectId: null })

    const titles = async (filter: Parameters<typeof listTasks>[2]) =>
      (await listTasks(db, USER, filter)).map((t) => t.title).sort()

    expect(await titles({ projectId: work.id })).toEqual(['Own'])
    expect(await titles({ projectId: work.id, includeSubprojects: true })).toEqual(['Child', 'Grandchild', 'Own'])
    expect(await titles({ projectId: clients.id, includeSubprojects: true })).toEqual(['Child', 'Grandchild'])
    expect(await titles({ projectId: null, includeSubprojects: true })).toEqual(['Inbox'])
  })

  it('leaves archived sub-projects out, as the app does', async () => {
    const work = await newProject('Work')
    const old = await newProject('Old', work.id)
    await createTask(db, USER, { title: 'Own', projectId: work.id })
    await createTask(db, USER, { title: 'Archived', projectId: old.id })
    await svc.updateProject(db, USER, { id: old.id, archived: true })

    const found = await listTasks(db, USER, { projectId: work.id, includeSubprojects: true })
    expect(found.map((t) => t.title)).toEqual(['Own'])
  })
})

describe('archiving', () => {
  it('hides an archived project and its sub-projects from the list, and brings them back', async () => {
    const work = await newProject('Work')
    const clients = await newProject('Clients', work.id)
    await newProject('Acme', clients.id)
    await newProject('Home')
    const names = async (includeArchived?: boolean) =>
      (await svc.listProjects(db, USER, { includeArchived })).map((p) => p.name)

    await svc.updateProject(db, USER, { id: clients.id, archived: true })
    expect(await names()).toEqual(['Work', 'Home'])
    expect(await names(true)).toEqual(['Work', 'Clients', 'Acme', 'Home'])

    await svc.updateProject(db, USER, { id: clients.id, archived: false })
    expect(await names()).toEqual(['Work', 'Clients', 'Acme', 'Home'])
  })
})

describe('reorder', () => {
  it('sets the whole order in one statement', async () => {
    const a = await newProject('A')
    const b = await newProject('B')
    const c = await newProject('C')
    const theirs = await svc.createProject(db, 'user_other', { name: 'Theirs' })
    const update = vi.spyOn(db, 'update')

    const list = await svc.reorderProjects(db, USER, [c.id, a.id, b.id, theirs.id])

    expect(update).toHaveBeenCalledTimes(1)
    expect(list.map((p) => p.name)).toEqual(['C', 'A', 'B'])
    expect((await svc.getProject(db, 'user_other', theirs.id))!.position).toBe(theirs.position)
  })
})

describe('a create sent again', () => {
  it('lands once and answers with the project it made', async () => {
    const first = await svc.createProject(db, USER, { name: 'Work' }, 'proj_retry')
    const again = await svc.createProject(db, USER, { name: 'Work' }, 'proj_retry')
    const different = await svc.createProject(db, USER, { name: 'Other', color: 'rose' }, 'proj_retry')

    expect(again).toEqual(first)
    expect(different).toEqual(first)
    expect(await svc.listProjects(db, USER)).toHaveLength(1)
  })

  it("refuses an id that's someone else's project", async () => {
    await svc.createProject(db, USER, { name: 'Work' }, 'proj_retry')

    await expect(svc.createProject(db, 'user_other', { name: 'Theirs' }, 'proj_retry')).rejects.toThrow(
      'Project id already in use: proj_retry',
    )
    expect(await svc.listProjects(db, 'user_other')).toEqual([])
  })
})
