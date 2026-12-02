import { describe, expect, it } from 'vitest'
import { ancestorsOf, buildProjectTree, rollUpCounts, subtreeIds, visibleRows, withoutArchived } from './project-tree'

const p = (id: string, parentId: string | null = null) => ({ id, parentId })

// Work › Clients › Acme, Work › Hiring, Home, all in position order.
const sample = () =>
  buildProjectTree([p('work'), p('clients', 'work'), p('home'), p('acme', 'clients'), p('hiring', 'work')])

const outline = (rows: { project: { id: string }; depth: number }[]) =>
  rows.map((r) => `${'-'.repeat(r.depth)}${r.project.id}`)

describe('buildProjectTree', () => {
  it('lists each project right after its parent, siblings in input order', () => {
    const tree = sample()
    expect(outline(tree.rows)).toEqual(['work', '-clients', '--acme', '-hiring', 'home'])
    expect(tree.rows.filter((r) => r.hasChildren).map((r) => r.project.id)).toEqual(['work', 'clients'])
  })

  it('treats a project whose parent is missing as top-level', () => {
    const tree = buildProjectTree([p('a'), p('b', 'archived'), p('c', 'b')])
    expect(outline(tree.rows)).toEqual(['a', 'b', '-c'])
    expect(tree.parentOf.get('b')).toBeNull()
  })

  it('never hangs on or hides projects in a cycle', () => {
    const tree = buildProjectTree([p('a', 'b'), p('b', 'a'), p('self', 'self'), p('c')])
    expect(outline(tree.rows)).toEqual(['self', 'c', 'a', '-b'])
    expect(subtreeIds(tree, 'a')).toEqual(new Set(['a', 'b']))
    expect(subtreeIds(tree, 'b')).toEqual(new Set(['b']))
    expect(ancestorsOf(tree, 'a')).toEqual([])
  })
})

describe('tree walks', () => {
  it('collects a subtree at any depth', () => {
    const tree = sample()
    expect(subtreeIds(tree, 'work')).toEqual(new Set(['work', 'clients', 'acme', 'hiring']))
    expect(subtreeIds(tree, 'clients')).toEqual(new Set(['clients', 'acme']))
    expect(subtreeIds(tree, 'home')).toEqual(new Set(['home']))
    expect(subtreeIds(tree, 'gone')).toEqual(new Set(['gone']))
  })

  it('lists ancestors top-level first', () => {
    const tree = sample()
    expect(ancestorsOf(tree, 'acme').map((x) => x.id)).toEqual(['work', 'clients'])
    expect(ancestorsOf(tree, 'work')).toEqual([])
    expect(ancestorsOf(tree, 'gone')).toEqual([])
  })

  it("rolls sub-projects' counts up into every ancestor", () => {
    const tree = sample()
    const counts = rollUpCounts(
      tree,
      new Map([
        ['work', 1],
        ['acme', 2],
        ['hiring', 4],
        ['home', 8],
        ['archived', 16],
      ]),
    )
    expect(counts.get('work')).toBe(7)
    expect(counts.get('clients')).toBe(2)
    expect(counts.get('acme')).toBe(2)
    expect(counts.get('home')).toBe(8)
    // A project outside the tree keeps its own count.
    expect(counts.get('archived')).toBe(16)
  })

  it('hides the rows under a collapsed project', () => {
    const tree = sample()
    expect(outline(visibleRows(tree, new Set()))).toEqual(outline(tree.rows))
    expect(outline(visibleRows(tree, new Set(['clients'])))).toEqual(['work', '-clients', '-hiring', 'home'])
    expect(outline(visibleRows(tree, new Set(['work', 'clients'])))).toEqual(['work', 'home'])
  })
})

describe('withoutArchived', () => {
  const a = (id: string, parentId: string | null = null, archived = false) => ({ id, parentId, archived })

  it('drops an archived project and everything under it, keeping order', () => {
    const projects = [a('work'), a('clients', 'work', true), a('home'), a('acme', 'clients'), a('deep', 'acme')]
    expect(withoutArchived(projects).map((x) => x.id)).toEqual(['work', 'home'])
  })

  it('keeps a project whose parent is missing, and survives a cycle', () => {
    const projects = [a('orphan', 'gone'), a('x', 'y'), a('y', 'x'), a('z', 'y', true)]
    expect(withoutArchived(projects).map((x) => x.id)).toEqual(['orphan', 'x', 'y'])
  })
})
