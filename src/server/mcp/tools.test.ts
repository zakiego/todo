// The read-only `query` tool runs whatever SELECT an assistant sends, so the
// guard in front of it is the only thing keeping one account out of another's
// rows, and everyone out of the credentials.
import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { freshDb } from '../services/test-db'
import type { DB } from '@/db'
import { createProject } from '../services/projects'
import { createTask } from '../services/tasks'
import { BLOCKED_TABLES, TOOLS_BY_NAME, USER_SCOPED_TABLES, sanitizeSelect, scopeQuery } from './tools'

describe('sanitizeSelect', () => {
  it('passes a scoped SELECT through, minus a trailing semicolon', () => {
    expect(sanitizeSelect('SELECT id FROM tasks WHERE user_id = :uid;')).toBe(
      'SELECT id FROM tasks WHERE user_id = :uid',
    )
  })

  it('takes an unscoped SELECT: scopeQuery does the scoping', () => {
    expect(() => sanitizeSelect('SELECT * FROM tasks')).not.toThrow()
    expect(() => sanitizeSelect('SELECT * FROM reminder_sends')).not.toThrow()
  })

  it('reads reminder_sends and focus_sessions, scoped or not', () => {
    expect(() => sanitizeSelect('SELECT count(*) FROM reminder_sends WHERE user_id = :uid')).not.toThrow()
    expect(() => sanitizeSelect('SELECT sum(focused_seconds) FROM focus_sessions')).not.toThrow()
    expect(() => sanitizeSelect('SELECT sum(focused_seconds) FROM focus_sessions WHERE user_id = :uid')).not.toThrow()
  })

  it('takes task_relations with or without the :uid filter', () => {
    expect(() => sanitizeSelect('SELECT * FROM task_relations')).not.toThrow()
    expect(() => sanitizeSelect('SELECT task_id, related_id FROM task_relations WHERE user_id = :uid')).not.toThrow()
  })

  it('takes the scratchpad and Todo pad with or without the :uid filter', () => {
    expect(() => sanitizeSelect('SELECT text FROM scratchpads')).not.toThrow()
    expect(() => sanitizeSelect('SELECT text FROM scratchpads WHERE user_id = :uid')).not.toThrow()
    expect(() => sanitizeSelect('SELECT text FROM todo_pads')).not.toThrow()
    expect(() => sanitizeSelect('SELECT text FROM todo_pads WHERE user_id = :uid')).not.toThrow()
  })

  it('refuses push subscriptions even when scoped', () => {
    expect(() => sanitizeSelect('SELECT * FROM push_subscriptions')).toThrow(/push_subscriptions/)
    expect(() => sanitizeSelect('SELECT endpoint FROM push_subscriptions WHERE user_id = :uid')).toThrow(
      /not queryable/,
    )
    expect(() => sanitizeSelect('select * from "PUSH_SUBSCRIPTIONS"')).toThrow(/not queryable/)
  })

  it("refuses the assistant's conversations, scoped or not", () => {
    expect(() => sanitizeSelect('SELECT content FROM chat_messages')).toThrow(/not queryable/)
    expect(() => sanitizeSelect('SELECT title FROM chat_threads WHERE user_id = :uid')).toThrow(/not queryable/)
  })

  it('refuses the auth tables', () => {
    expect(() => sanitizeSelect('SELECT * FROM session')).toThrow(/not queryable/)
    expect(() => sanitizeSelect('SELECT token FROM mcp_tokens WHERE user_id = :uid')).toThrow(/not queryable/)
  })

  it('takes one SELECT and nothing else', () => {
    expect(() => sanitizeSelect('DELETE FROM tasks WHERE user_id = :uid')).toThrow(/read-only SELECT/)
    expect(() => sanitizeSelect('SELECT 1; SELECT 2')).toThrow(/one statement/)
    expect(sanitizeSelect('-- count\nSELECT 1')).toBe('SELECT 1')
  })
})

describe('sanitizeSelect on tags', () => {
  it('takes the tags table with or without the :uid filter', () => {
    expect(() => sanitizeSelect('SELECT * FROM tags')).not.toThrow()
    expect(() => sanitizeSelect('SELECT name FROM tags WHERE user_id = :uid')).not.toThrow()
  })
})

describe('table classification', () => {
  it('refuses the changes feed tombstones and the page-level tables', () => {
    expect(() => sanitizeSelect('SELECT id FROM deleted_records WHERE user_id = :uid')).toThrow(/not queryable/)
    expect(() => sanitizeSelect('SELECT * FROM dbstat')).toThrow(/not queryable/)
    expect(() => sanitizeSelect('SELECT * FROM sqlite_dbpage')).toThrow(/not queryable/)
  })

  it('puts every table in the schema on exactly one list', () => {
    const db = freshDb()
    const sqlite = (db as unknown as { $client: Database.Database }).$client
    const names = (
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((r) => r.name)
    expect(names.length).toBeGreaterThan(20)
    for (const name of names) {
      const lists = [BLOCKED_TABLES, USER_SCOPED_TABLES].filter((l) => l.includes(name))
      expect(lists.length, `${name} must be blocked or user-scoped, not both or neither`).toBe(1)
    }
  })
})

// The tool's handler on a real SQLite, with the raw handle dressed as the D1
// surface it uses.
function d1Of(db: DB): D1Database {
  const sqlite = (db as unknown as { $client: Database.Database }).$client
  return {
    prepare: (text: string) => ({
      bind: (...binds: unknown[]) => ({ all: async () => ({ results: sqlite.prepare(text).all(...binds) }) }),
    }),
  } as unknown as D1Database
}

async function runQuery(db: DB, userId: string, sql: string): Promise<unknown[]> {
  const res = (await TOOLS_BY_NAME.get('query')!.handler({ db, userId, d1: d1Of(db) }, { sql })) as { rows: unknown[] }
  return res.rows
}

describe('query tool', () => {
  async function seeded() {
    const db = freshDb()
    await createTask(db, 'user_a', { title: 'Mine', projectId: null })
    await createTask(db, 'user_b', { title: 'Theirs', projectId: null })
    await createProject(db, 'user_a', { name: 'Mine' })
    await createProject(db, 'user_b', { name: 'Theirs' })
    return db
  }

  it("only returns the caller's rows, whatever the WHERE says", async () => {
    const db = await seeded()
    expect(await runQuery(db, 'user_a', 'SELECT title FROM tasks')).toEqual([{ title: 'Mine' }])
    for (const sql of [
      'SELECT title FROM tasks',
      'SELECT title FROM tasks WHERE :uid = :uid',
      'SELECT title FROM tasks WHERE user_id = :uid OR 1 = 1',
      'SELECT (SELECT group_concat(title) FROM tasks) AS title',
      'SELECT title FROM "TASKS"',
      'SELECT t.title FROM tasks t JOIN projects p ON p.user_id <> t.user_id OR p.user_id = t.user_id',
    ]) {
      expect(JSON.stringify(await runQuery(db, 'user_a', sql)), sql).not.toContain('Theirs')
    }
    expect(await runQuery(db, 'user_a', "SELECT title FROM tasks WHERE user_id = 'user_b'")).toEqual([])
  })

  it('still takes the documented user_id = :uid form', async () => {
    const db = await seeded()
    expect(await runQuery(db, 'user_a', 'SELECT title FROM tasks WHERE user_id = :uid')).toEqual([{ title: 'Mine' }])
  })

  it('refuses a schema name', () => {
    for (const sql of [
      'SELECT * FROM main.tasks',
      'SELECT * FROM "main"."tasks"',
      'SELECT * FROM MAIN/**/.tasks',
      "SELECT * FROM 'main'.tasks",
      'SELECT * FROM temp.sqlite_master',
    ]) {
      expect(() => sanitizeSelect(sql), sql).toThrow(/main|temp/)
    }
    expect(() => sanitizeSelect("SELECT title FROM tasks WHERE title LIKE '%domain%'")).not.toThrow()
  })

  it('wraps every user-scoped table', () => {
    const scoped = scopeQuery('SELECT 1')
    for (const t of USER_SCOPED_TABLES) {
      expect(scoped).toContain(`${t} AS (SELECT * FROM main.${t} WHERE user_id = :uid)`)
    }
    expect(scoped.endsWith('SELECT 1')).toBe(true)
  })
})
