// Tasks and rules carry tag ids; what goes back to an MCP client names them
// too, in a `tags` array right after each `tagIds`, the way the tools read
// before tags had ids.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import { freshDb } from '../services/test-db'
import { dispatch } from './server'
import { withTagNames } from './tag-names'
import type { ToolCtx } from './tools'

describe('withTagNames', () => {
  const names = new Map([
    ['tag_a', 'errand'],
    ['tag_b', 'home'],
  ])

  it('puts the names right after every tagIds, at any depth', () => {
    const value = {
      date: '2026-09-22',
      today: [{ id: 't1', tagIds: ['tag_b', 'tag_a'], title: 'x' }],
      rule: { tagIds: [] },
    }
    const shown = withTagNames(value, names) as typeof value & {
      today: Record<string, unknown>[]
      rule: Record<string, unknown>
    }
    expect(Object.keys(shown.today[0])).toEqual(['id', 'tagIds', 'tags', 'title'])
    expect(shown.today[0].tags).toEqual(['home', 'errand'])
    expect(shown.rule.tags).toEqual([])
  })

  it('leaves an unknown id unnamed and anything without tagIds alone', () => {
    expect(withTagNames({ tagIds: ['tag_a', 'tag_gone'], tags: ['stale'] }, names)).toEqual({
      tagIds: ['tag_a', 'tag_gone'],
      tags: ['errand'],
    })
    const plain = { id: 'tag_a', name: 'errand', tags: ['kept'] }
    expect(withTagNames(plain, names)).toEqual(plain)
    expect(withTagNames(null, names)).toBeNull()
  })
})

describe('tools/call', () => {
  let db: DB
  beforeEach(() => {
    db = freshDb()
  })

  async function callTool(name: string, args: unknown, d1: unknown = undefined) {
    const ctx: ToolCtx = { db, userId: 'user_test', d1: d1 as D1Database }
    const res = await dispatch(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      ctx,
      '',
    )
    const { content, isError } = res!.result as { content: { text: string }[]; isError?: boolean }
    if (isError) throw new Error(content[0].text)
    return JSON.parse(content[0].text) as unknown
  }

  it('names the tags on the tasks a tool returns', async () => {
    const created = (await callTool('create_task', { title: 'Milk', projectId: null, tags: ['errand'] })) as {
      tagIds: string[]
      tags: string[]
    }
    expect(created.tags).toEqual(['errand'])
    const [listed] = (await callTool('list_tasks', {})) as { tagIds: string[]; tags: string[] }[]
    expect(listed).toMatchObject({ tagIds: created.tagIds, tags: ['errand'] })
  })

  it('leaves query rows as the SQL selected them', async () => {
    const rows = [{ tagIds: ['tag_x'] }]
    const d1 = { prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) }
    const sql = 'SELECT tag_id AS tagIds FROM task_tags WHERE user_id = :uid'
    const res = (await callTool('query', { sql }, d1)) as { rows: unknown[] }
    expect(res.rows).toEqual(rows)
  })
})
