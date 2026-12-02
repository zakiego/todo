// Service tests for mindmaps: maps saved whole by the app and changed by idea
// id from MCP, run against a real in-memory SQLite built from the shipped
// migrations.
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { MINDMAP_NODES_MAX, MINDMAP_TEXT_MAX } from '@/lib/constants'
import { toOutline, type MindNode } from '@/lib/mindmap-tree'
import { freshDb } from './test-db'
import {
  checkNodes,
  createMindmap,
  deleteMindmap,
  getMindmap,
  listMindmaps,
  saveMindmap,
  updateMindmap,
} from './mindmap'

const USER = 'user_test'
const OTHER = 'user_other'
const T0 = Date.UTC(2026, 10, 24, 9, 0, 0)
const MM = 'mm_test1'

const n = (id: string, text = id, children: MindNode[] = []): MindNode => ({ id, text, children })

let db: DB
beforeEach(async () => {
  db = freshDb()
  for (const id of [USER, OTHER]) {
    await db.insert(schema.user).values({
      id,
      name: id,
      email: `${id}@example.com`,
      createdAt: new Date(T0),
      updatedAt: new Date(T0),
    })
  }
})

describe('mindmaps', () => {
  it('starts a map empty, or from an outline', async () => {
    expect(await createMindmap(db, USER, { id: MM }, T0)).toEqual({
      id: MM,
      title: '',
      nodes: [],
      createdAt: T0,
      updatedAt: T0,
    })
    const made = await createMindmap(db, USER, { title: ' Launch \n plan ', outline: '- Goals\n  - Ship\n- Risks' }, T0)
    expect(made.id).toMatch(/^mm_/)
    expect(made.title).toBe('Launch plan')
    expect(toOutline(made.nodes)).toBe('- Goals\n  - Ship\n- Risks')
  })

  it('makes one only once when the same id comes again', async () => {
    await createMindmap(db, USER, { id: MM, title: 'First' }, T0)
    expect((await createMindmap(db, USER, { id: MM, title: 'Again' }, T0 + 1)).title).toBe('First')
    expect(await db.select().from(schema.mindmaps)).toHaveLength(1)
  })

  it('lists the last changed first, each account apart', async () => {
    await createMindmap(db, USER, { id: 'mm_a', title: 'A' }, T0)
    await createMindmap(db, USER, { id: 'mm_b', title: 'B' }, T0 + 1000)
    await saveMindmap(db, USER, { id: 'mm_a', title: 'A', nodes: [n('x', 'Goals', [n('y', 'Ship')]), n('z', 'Risks')] }, T0 + 2000)
    await createMindmap(db, OTHER, { id: 'mm_c' }, T0)
    const list = await listMindmaps(db, USER)
    expect(list.map((m) => [m.id, m.preview, m.nodeCount])).toEqual([
      ['mm_a', 'Goals · Risks', 3],
      ['mm_b', '', 0],
    ])
    await expect(getMindmap(db, OTHER, { id: 'mm_a' })).rejects.toThrow(/No mindmap/)
  })

  it('saves the whole map, tidied, and brings back one deleted elsewhere', async () => {
    const saved = await saveMindmap(db, USER, { id: MM, title: ' Plan ', nodes: [n('x', '  two \n lines ')] }, T0)
    expect(saved.title).toBe('Plan')
    expect(saved.nodes).toEqual([n('x', 'two lines')])
    await deleteMindmap(db, USER, { id: MM })
    expect((await saveMindmap(db, USER, { id: MM, title: 'Plan', nodes: [] }, T0 + 1)).id).toBe(MM)
  })

  it("won't save over another account's map", async () => {
    await createMindmap(db, OTHER, { id: MM, title: 'Theirs' }, T0)
    await expect(saveMindmap(db, USER, { id: MM, title: 'Mine', nodes: [] }, T0)).rejects.toThrow(/No mindmap/)
    expect((await getMindmap(db, OTHER, { id: MM })).title).toBe('Theirs')
  })

  it('turns down a tree past the limits or with an id used twice', () => {
    const many = Array.from({ length: MINDMAP_NODES_MAX + 1 }, (_, i) => n(`n_${i}`))
    expect(() => checkNodes(many)).toThrow(/at most/)
    let deep: MindNode = n('d_0')
    for (let i = 1; i <= 17; i++) deep = n(`d_${i}`, 'x', [deep])
    expect(() => checkNodes([deep])).toThrow(/levels deep/)
    expect(() => checkNodes([n('a'), n('b', 'b', [n('a')])])).toThrow(/used twice/)
    expect(() => checkNodes([n('root')])).toThrow(/used twice/)
  })

  it('cuts an idea from an outline to the longest the app can save', async () => {
    const m = await createMindmap(db, USER, { id: MM, outline: `- ${'x'.repeat(MINDMAP_TEXT_MAX + 50)}` }, T0)
    expect(m.nodes[0].text).toHaveLength(MINDMAP_TEXT_MAX)
    await expect(saveMindmap(db, USER, { id: MM, title: '', nodes: m.nodes }, T0 + 1)).resolves.toBeTruthy()
  })

  it('changes ideas by id: edit, add, move, then remove', async () => {
    await saveMindmap(db, USER, { id: MM, title: 'Plan', nodes: [n('a', 'Goals'), n('b', 'Risks', [n('b1', 'Time')])] }, T0)
    const m = await updateMindmap(
      db,
      USER,
      {
        id: MM,
        title: 'Launch',
        edit: [{ id: 'a', text: 'Aims' }],
        add: [
          { parentId: 'a', text: 'Ship v1' },
          { outline: '- Budget\n  - Ads' },
        ],
        move: [{ id: 'b1', parentId: 'a', index: 0 }],
        remove: ['b'],
      },
      T0 + 1,
    )
    expect(m.title).toBe('Launch')
    expect(toOutline(m.nodes)).toBe('- Aims\n  - Time\n  - Ship v1\n- Budget\n  - Ads')
  })

  it('replaces every idea with an outline, alone', async () => {
    await saveMindmap(db, USER, { id: MM, title: 'Plan', nodes: [n('a')] }, T0)
    const m = await updateMindmap(db, USER, { id: MM, outline: '- One\n- Two' }, T0 + 1)
    expect(toOutline(m.nodes)).toBe('- One\n- Two')
    await expect(updateMindmap(db, USER, { id: MM, outline: '- x', remove: ['a'] })).rejects.toThrow(/alone/)
    await expect(updateMindmap(db, USER, { id: MM })).rejects.toThrow(/Pass/)
  })

  it('names the idea it cannot find', async () => {
    await saveMindmap(db, USER, { id: MM, title: 'Plan', nodes: [n('a')] }, T0)
    await expect(updateMindmap(db, USER, { id: MM, remove: ['zz'] })).rejects.toThrow(/No idea with id zz/)
    await expect(updateMindmap(db, USER, { id: MM, add: [{ parentId: 'zz', text: 'x' }] })).rejects.toThrow(/zz/)
    await expect(updateMindmap(db, USER, { id: MM, move: [{ id: 'a', parentId: 'a' }] })).rejects.toThrow(/under itself/)
  })

  it('deletes a map', async () => {
    await createMindmap(db, USER, { id: MM }, T0)
    expect(await deleteMindmap(db, OTHER, { id: MM })).toEqual({ deleted: false })
    expect(await deleteMindmap(db, USER, { id: MM })).toEqual({ deleted: true })
    expect(await listMindmaps(db, USER)).toEqual([])
  })
})
