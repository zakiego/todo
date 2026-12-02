import { describe, expect, it } from 'vitest'
import {
  countNodes,
  depthOf,
  findNode,
  fromOutline,
  insertNode,
  mindmapPreview,
  moveNode,
  parseDoc,
  removeNode,
  ROOT_ID,
  serializeDoc,
  shiftNode,
  toOutline,
  updateNode,
  type MindNode,
} from './mindmap-tree'

const n = (id: string, text = id, children: MindNode[] = []): MindNode => ({ id, text, children })

// root ─ a ─ a1
//      │   └ a2
//      └ b
const tree = (): MindNode[] => [n('a', 'A', [n('a1', 'A1'), n('a2', 'A2')]), n('b', 'B')]

describe('mindmap tree', () => {
  it('finds an idea with its parent, place and level', () => {
    expect(findNode(tree(), 'a2')).toMatchObject({ parentId: 'a', index: 1, depth: 2 })
    expect(findNode(tree(), 'b')).toMatchObject({ parentId: ROOT_ID, index: 1, depth: 1 })
    expect(findNode(tree(), 'zz')).toBeNull()
  })

  it('counts ideas and levels', () => {
    expect(countNodes(tree())).toBe(4)
    expect(depthOf(tree())).toBe(2)
    expect(depthOf([])).toBe(0)
  })

  it('adds under the centre or an idea, opening a folded branch', () => {
    const folded = updateNode(tree(), 'a', (x) => ({ ...x, collapsed: true }))
    const next = insertNode(folded, 'a', n('a3'), 0)
    expect(findNode(next, 'a')?.node.collapsed).toBeUndefined()
    expect(findNode(next, 'a')?.node.children.map((c) => c.id)).toEqual(['a3', 'a1', 'a2'])
    expect(insertNode(tree(), ROOT_ID, n('c')).map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('keeps branches it did not touch', () => {
    const before = tree()
    const next = updateNode(before, 'b', (x) => ({ ...x, text: 'Bee' }))
    expect(next[0]).toBe(before[0])
    expect(next[1].text).toBe('Bee')
    expect(updateNode(before, 'nope', (x) => x)).toBe(before)
  })

  it('removes an idea with everything under it', () => {
    expect(countNodes(removeNode(tree(), 'a'))).toBe(1)
    expect(removeNode(tree(), 'a1')[0].children.map((c) => c.id)).toEqual(['a2'])
  })

  it('moves a branch, and never under itself', () => {
    const next = moveNode(tree(), 'a2', 'b')
    expect(findNode(next, 'a2')).toMatchObject({ parentId: 'b', depth: 2 })
    expect(() => moveNode(tree(), 'a', 'a1')).toThrow(/under itself/)
    expect(() => moveNode(tree(), 'a', 'zz')).toThrow(/No idea/)
  })

  it('shifts an idea among its siblings, stopping at the ends', () => {
    expect(shiftNode(tree(), 'b', -1).map((c) => c.id)).toEqual(['b', 'a'])
    const same = tree()
    expect(shiftNode(same, 'a', -1)).toBe(same)
  })

  it('reads and writes an indented list', () => {
    let i = 0
    const nodes = fromOutline('- Goals\n  - Ship v1\n\n    * beta\n- Risks\n\t- Time\n1. Last', () => `n_${++i}`)
    expect(toOutline(nodes)).toBe('- Goals\n  - Ship v1\n    - beta\n- Risks\n  - Time\n- Last')
    expect(nodes[0].id).toBe('n_1')
  })

  it('puts a line indented past its parent one level under it', () => {
    const nodes = fromOutline('a\n        b\n  c')
    expect(nodes).toHaveLength(1)
    expect(nodes[0].children.map((c) => c.text)).toEqual(['b', 'c'])
  })

  it('serializes the same map to the same string', () => {
    const a = serializeDoc({ title: 'T', nodes: [{ text: 'x', id: 'x', children: [], collapsed: false }] })
    const b = serializeDoc({ title: 'T', nodes: [n('x')] })
    expect(a).toBe(b)
    expect(parseDoc(a)).toEqual({ title: 'T', nodes: [n('x')] })
    expect(parseDoc('not json')).toEqual({ title: '', nodes: [] })
  })

  it('previews the first level in a line', () => {
    expect(mindmapPreview(tree())).toBe('A · B')
  })
})
