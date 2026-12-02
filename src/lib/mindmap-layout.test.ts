import { describe, expect, it } from 'vitest'
import { edgePath, H_GAP, layoutMindmap, neighbour, splitSides } from './mindmap-layout'
import { ROOT_ID, type MindNode } from './mindmap-tree'

const n = (id: string, children: MindNode[] = [], collapsed?: boolean): MindNode => ({ id, text: id, children, collapsed })
const size = () => ({ w: 100, h: 30 })

describe('mindmap layout', () => {
  it('splits the first level about half and half by what each holds', () => {
    expect(splitSides([])).toBe(0)
    expect(splitSides([n('a')])).toBe(1)
    expect(splitSides([n('a'), n('b')])).toBe(1)
    expect(splitSides([n('a', [n('a1'), n('a2'), n('a3')]), n('b'), n('c')])).toBe(1)
    expect(splitSides([n('a'), n('b'), n('c'), n('d')])).toBe(2)
  })

  it('puts the title in the centre and branches either side of it', () => {
    const { nodes } = layoutMindmap([n('a', [n('a1')]), n('b')], size)
    const root = nodes.get(ROOT_ID)!
    expect([root.x, root.y]).toEqual([0, 0])
    expect(nodes.get('a')!.side).toBe(1)
    expect(nodes.get('a')!.x).toBe(50 + H_GAP + 50)
    expect(nodes.get('a1')!.x).toBe(nodes.get('a')!.x + 100 + H_GAP)
    expect(nodes.get('b')!.side).toBe(-1)
    expect(nodes.get('b')!.x).toBe(-(50 + H_GAP + 50))
  })

  it('centres an idea on the ideas it branches into', () => {
    const { nodes } = layoutMindmap([n('a', [n('a1'), n('a2'), n('a3')])], size)
    const ys = ['a1', 'a2', 'a3'].map((id) => nodes.get(id)!.y)
    expect(ys[1]).toBe(nodes.get('a')!.y)
    expect(ys[0]).toBeLessThan(ys[1])
    expect(ys[2]).toBeGreaterThan(ys[1])
  })

  it('reads the left side from the bottom up', () => {
    const { nodes } = layoutMindmap([n('a'), n('b'), n('c'), n('d')], size)
    expect(nodes.get('c')!.side).toBe(-1)
    expect(nodes.get('c')!.y).toBeGreaterThan(nodes.get('d')!.y)
  })

  it('leaves folded ideas out and counts them', () => {
    const { nodes } = layoutMindmap([n('a', [n('a1', [n('a11')])], true)], size)
    expect(nodes.has('a1')).toBe(false)
    expect(nodes.get('a')!.folded).toBe(2)
  })

  it('joins an idea to its parent edge to edge', () => {
    const { nodes } = layoutMindmap([n('a'), n('b')], size)
    expect(edgePath(nodes.get(ROOT_ID)!, nodes.get('a')!)).toMatch(/^M50,0 /)
    expect(edgePath(nodes.get(ROOT_ID)!, nodes.get('b')!)).toMatch(/^M-50,0 /)
  })

  it('moves with the arrow keys the way the map is drawn', () => {
    const layout = layoutMindmap([n('a', [n('a1'), n('a2')]), n('b')], size)
    expect(neighbour(layout, ROOT_ID, 'right')).toBe('a')
    expect(neighbour(layout, ROOT_ID, 'left')).toBe('b')
    expect(neighbour(layout, 'a', 'right')).toMatch(/^a[12]$/)
    expect(neighbour(layout, 'a1', 'left')).toBe('a')
    expect(neighbour(layout, 'a1', 'down')).toBe('a2')
    expect(neighbour(layout, 'a2', 'down')).toBeNull()
    expect(neighbour(layout, 'b', 'right')).toBe(ROOT_ID)
  })
})
