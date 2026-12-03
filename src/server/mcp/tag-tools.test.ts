// The MCP tag tools and the related-task ones, called the way a client calls
// them: through the tool registry and the JSON-RPC dispatcher, on an in-memory
// database.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import type { Task } from '@/lib/types'
import { createProject } from '../services/projects'
import { freshDb } from '../services/test-db'
import type { TagWithCounts } from '../services/tags'
import { dispatch } from './server'
import { TOOLS_BY_NAME } from './tools'

const USER = 'user_test'
let db: DB
beforeEach(() => {
  db = freshDb()
})

const ctx = () => ({ db, userId: USER, d1: undefined as never })
const call = (name: string, args: unknown) => TOOLS_BY_NAME.get(name)!.handler(ctx(), args)

describe('tag tools', () => {
  it('advertises every tool with a JSON schema', async () => {
    const res = await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx(), '')
    const names = (res!.result as { tools: { name: string }[] }).tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining(['create_tag', 'update_tag', 'rename_tag', 'delete_tag', 'list_tags']),
    )
    expect(names).toEqual(expect.arrayContaining(['get_todo_pad', 'update_todo_pad']))
    expect(names).toEqual(expect.arrayContaining(['get_timer', 'start_timer', 'timer_action', 'list_timer_runs']))
    expect(names).toEqual(expect.arrayContaining(['list_notebooks', 'get_notebook', 'create_notebook', 'update_notebook', 'delete_notebook']))
    expect(names).toEqual(expect.arrayContaining(['list_mindmaps', 'get_mindmap', 'create_mindmap', 'update_mindmap', 'delete_mindmap']))
    expect(names).toHaveLength(67)
  })

  it('creates, updates, lists and deletes tags', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const tag = (await call('create_tag', { name: '#visit', projectId: work.id })) as TagWithCounts
    expect(tag).toMatchObject({ name: 'visit', projectId: work.id })

    const updated = (await call('update_tag', { id: tag.id, name: 'Site visit', color: 'rose' })) as TagWithCounts
    expect(updated).toMatchObject({ name: 'Site visit', color: 'rose', projectId: work.id })

    await call('create_task', { title: 'Go', projectId: work.id, tags: ['site visit'] })
    const listed = (await call('list_tags', {})) as TagWithCounts[]
    expect(listed).toEqual([expect.objectContaining({ id: tag.id, projectName: 'Work', count: 1, openCount: 1 })])

    expect(await call('delete_tag', { id: tag.id })).toEqual({ id: tag.id, tag: 'Site visit', removedFrom: 1 })
    expect(await call('list_tags', {})).toEqual([])
    await expect(call('delete_tag', {})).rejects.toThrow('either `tag` or `id`')
  })

  it('finds tasks by tag name, tag id and in search', async () => {
    const t = (await call('create_task', { title: 'Tagged', projectId: null, tags: ['input'] })) as Task
    await call('create_task', { title: 'Other', projectId: null })

    const titles = (tasks: unknown) => (tasks as Task[]).map((x) => x.title)
    expect(titles(await call('list_tasks', { tags: ['Input'] }))).toEqual(['Tagged'])
    expect(titles(await call('list_tasks', { tagIds: t.tagIds }))).toEqual(['Tagged'])
    expect(titles(await call('search_tasks', { query: '#inp' }))).toEqual(['Tagged'])
  })
})

describe('related tools', () => {
  const newTask = async (title: string) => (await call('create_task', { title, projectId: null })) as Task
  const relatedOf = async (id: string) => ((await call('get_task', { id })) as Task).related

  it('relates two tasks, and takes the link off from the other end', async () => {
    const a = await newTask('A')
    const b = await newTask('B')

    expect(await call('add_related', { taskId: a.id, relatedId: b.id })).toMatchObject({ id: a.id, related: [b.id] })
    expect(await relatedOf(b.id)).toEqual([a.id])

    expect(await call('remove_related', { taskId: b.id, relatedId: a.id })).toMatchObject({ id: b.id, related: [] })
    expect(await relatedOf(a.id)).toEqual([])
    await expect(call('add_related', { taskId: a.id, relatedId: a.id })).rejects.toThrow('itself')
  })

  it('replaces the whole set through update_task', async () => {
    const [a, b, c] = [await newTask('A'), await newTask('B'), await newTask('C')]
    await call('add_related', { taskId: a.id, relatedId: b.id })

    expect(await call('update_task', { id: a.id, related: [c.id] })).toMatchObject({ related: [c.id] })
    expect(await relatedOf(b.id)).toEqual([])
    const listed = (await call('list_tasks', {})) as Task[]
    expect(listed.find((t) => t.id === c.id)!.related).toEqual([a.id])
  })
})
