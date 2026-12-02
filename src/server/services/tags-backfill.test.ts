// The migration that turns free-text tags into rows (0018_backfill_tags.sql).
// It runs once, on real data, so it's tested on rows written the way they
// looked before it: names in task_tags.tag and in each rule's JSON.
import { beforeEach, describe, expect, it } from 'vitest'
import { freshDb } from './test-db'
import type { StagedDb } from './test-db'

let staged: StagedDb
beforeEach(() => {
  staged = freshDb({ upTo: '0016' })
})

function task(id: string, userId = 'user_a') {
  staged.sqlite
    .prepare('INSERT INTO tasks (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, 0, 0)')
    .run(id, userId, id)
}

function tagTask(taskId: string, tag: string, userId = 'user_a') {
  staged.sqlite.prepare('INSERT INTO task_tags (task_id, user_id, tag) VALUES (?, ?, ?)').run(taskId, userId, tag)
}

function rule(id: string, tags: string) {
  staged.sqlite
    .prepare(
      `INSERT INTO recurring_rules (id, user_id, title, tags, frequency, start_date, created_at, updated_at)
       VALUES (?, 'user_a', ?, ?, 'daily', '2026-09-22', 0, 0)`,
    )
    .run(id, id, tags)
}

interface TagRow {
  id: string
  user_id: string
  project_id: string | null
  name: string
  color: string
  created_at: number
}

function migrated() {
  staged.migrateRest()
  const tags = staged.sqlite.prepare('SELECT * FROM tags ORDER BY user_id, name').all() as TagRow[]
  const links = staged.sqlite.prepare('SELECT task_id, tag_id FROM task_tags ORDER BY rowid').all() as {
    task_id: string
    tag_id: string
  }[]
  const rules = staged.sqlite.prepare('SELECT id, tag_ids FROM recurring_rules ORDER BY id').all() as {
    id: string
    tag_ids: string
  }[]
  const nameOf = new Map(tags.map((t) => [t.id, t.name] as const))
  const tagsOn = (taskId: string) => links.filter((l) => l.task_id === taskId).map((l) => nameOf.get(l.tag_id))
  const ruleTags = (id: string) =>
    (JSON.parse(rules.find((r) => r.id === id)!.tag_ids) as string[]).map((t) => nameOf.get(t)).sort()
  return { tags, links, tagsOn, ruleTags }
}

describe('backfilling tags', () => {
  it('makes one universal slate tag per name, spelled the way it is used most', () => {
    for (const id of ['t1', 't2', 't3']) task(id)
    tagTask('t1', 'input')
    tagTask('t1', 'bunyan')
    tagTask('t2', 'Input')
    tagTask('t3', 'input')

    const { tags, tagsOn } = migrated()
    expect(tags.map((t) => t.name)).toEqual(['bunyan', 'input'])
    for (const t of tags) {
      expect(t).toMatchObject({ user_id: 'user_a', project_id: null, color: 'slate' })
      expect(t.id).toMatch(/^tag_[0-9a-f]{20}$/)
      // Seconds, as drizzle's timestamp mode reads them.
      expect(t.created_at).toBeGreaterThan(1_700_000_000)
      expect(t.created_at).toBeLessThan(10_000_000_000)
    }
    expect(tagsOn('t1')).toEqual(['input', 'bunyan'])
    expect(tagsOn('t2')).toEqual(['input'])
    expect(tagsOn('t3')).toEqual(['input'])
  })

  it('normalizes names, and keeps one link where two spellings met on a task', () => {
    task('t1')
    task('t2')
    tagTask('t1', 'Visit')
    tagTask('t1', 'visit')
    tagTask('t2', '#automation')
    tagTask('t2', ' ')

    const { tags, links, tagsOn } = migrated()
    expect(tags.map((t) => t.name)).toEqual(['Visit', 'automation'])
    expect(tagsOn('t1')).toEqual(['Visit'])
    expect(tagsOn('t2')).toEqual(['automation'])
    expect(links.some((l) => l.tag_id === '')).toBe(false)
  })

  it("keeps each user's tags apart", () => {
    task('mine')
    task('theirs', 'user_b')
    tagTask('mine', 'input')
    tagTask('theirs', 'input', 'user_b')

    const { tags, links } = migrated()
    expect(tags.map((t) => [t.user_id, t.name])).toEqual([
      ['user_a', 'input'],
      ['user_b', 'input'],
    ])
    const tagOf = (taskId: string) => links.find((l) => l.task_id === taskId)!.tag_id
    expect(tags.find((t) => t.user_id === 'user_b')!.id).toBe(tagOf('theirs'))
    expect(tagOf('mine')).not.toBe(tagOf('theirs'))
  })

  it("turns a rule's names into tag ids, making tags only rules used", () => {
    task('t1')
    tagTask('t1', 'input')
    rule('rec_1', '["Deploy", "INPUT", " deploy "]')
    rule('rec_2', 'not json')
    rule('rec_3', '{"a": "b"}')
    rule('rec_4', '[]')

    const { tags, ruleTags } = migrated()
    expect(tags.map((t) => t.name)).toEqual(['Deploy', 'input'])
    expect(ruleTags('rec_1')).toEqual(['Deploy', 'input'])
    expect(ruleTags('rec_2')).toEqual([])
    expect(ruleTags('rec_3')).toEqual([])
    expect(ruleTags('rec_4')).toEqual([])
  })
})
