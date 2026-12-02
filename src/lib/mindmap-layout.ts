// Where each idea sits on the canvas. The title is in the centre and its
// branches fan out to both sides, balanced by how much each one holds, read
// clockwise: down the right, then up the left. Each side is a plain tree: a
// level per column, and every idea centred on the ideas it branches into.
// Pure: sizes come in (measured on the page), positions go out.
import { countNodes, ROOT_ID, type MindNode } from './mindmap-tree'

export interface Size {
  w: number
  h: number
}

export interface Placed {
  id: string
  /** The idea's centre. */
  x: number
  y: number
  w: number
  h: number
  /** 1 for the right side, -1 for the left, 0 for the title. */
  side: 1 | -1 | 0
  depth: number
  /** Which first-level branch it's on (its colour). -1 for the title. */
  branch: number
  parentId: string | null
  /** How many ideas are folded away under it. */
  folded: number
  childIds: string[]
}

export interface Layout {
  nodes: Map<string, Placed>
  /** Parent first, so a walk draws lines under the ideas they join. */
  order: Placed[]
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

/** Columns apart. */
export const H_GAP = 56
/** Rows apart, within a branch and between first-level branches. */
export const V_GAP = 10
export const BRANCH_GAP = 22

const leaves = (n: MindNode): number =>
  n.collapsed || !n.children.length ? 1 : n.children.reduce((sum, c) => sum + leaves(c), 0)

/** Which first-level ideas go right: the first ones, until they hold about half. */
export function splitSides(nodes: readonly MindNode[]): number {
  if (nodes.length < 2) return nodes.length
  const weights = nodes.map(leaves)
  const total = weights.reduce((a, b) => a + b, 0)
  let sum = 0
  for (let i = 0; i < nodes.length; i++) {
    sum += weights[i]
    if (sum >= total / 2) return Math.min(i + 1, nodes.length - 1)
  }
  return nodes.length - 1
}

export function layoutMindmap(nodes: readonly MindNode[], sizeOf: (id: string) => Size): Layout {
  const placed = new Map<string, Placed>()
  const order: Placed[] = []
  const heights = new Map<string, number>()

  const height = (n: MindNode): number => {
    const own = sizeOf(n.id).h
    let h = own
    if (!n.collapsed && n.children.length) {
      const kids = n.children.reduce((sum, c) => sum + height(c), 0) + V_GAP * (n.children.length - 1)
      h = Math.max(own, kids)
    }
    heights.set(n.id, h)
    return h
  }

  const place = (
    n: MindNode,
    side: 1 | -1,
    edge: number,
    y: number,
    depth: number,
    branch: number,
    parentId: string,
  ) => {
    const { w, h } = sizeOf(n.id)
    const open = !n.collapsed
    const p: Placed = {
      id: n.id,
      x: edge + (side * w) / 2,
      y,
      w,
      h,
      side,
      depth,
      branch,
      parentId,
      folded: open ? 0 : countNodes(n.children),
      childIds: open ? n.children.map((c) => c.id) : [],
    }
    placed.set(n.id, p)
    order.push(p)
    if (!open || !n.children.length) return
    const total = n.children.reduce((sum, c) => sum + (heights.get(c.id) ?? 0), 0) + V_GAP * (n.children.length - 1)
    let top = y - total / 2
    for (const c of n.children) {
      const ch = heights.get(c.id) ?? 0
      place(c, side, edge + side * (w + H_GAP), top + ch / 2, depth + 1, branch, n.id)
      top += ch + V_GAP
    }
  }

  const root = sizeOf(ROOT_ID)
  const rootPlaced: Placed = {
    id: ROOT_ID,
    x: 0,
    y: 0,
    w: root.w,
    h: root.h,
    side: 0,
    depth: 0,
    branch: -1,
    parentId: null,
    folded: 0,
    childIds: nodes.map((n) => n.id),
  }
  placed.set(ROOT_ID, rootPlaced)
  order.push(rootPlaced)

  const cut = splitSides(nodes)
  const sides: [1 | -1, { n: MindNode; branch: number }[]][] = [
    [1, nodes.slice(0, cut).map((n, i) => ({ n, branch: i }))],
    // Clockwise: the left side reads from the bottom up.
    [-1, nodes.slice(cut).map((n, i) => ({ n, branch: cut + i })).reverse()],
  ]
  for (const [side, list] of sides) {
    if (!list.length) continue
    for (const { n } of list) height(n)
    const total = list.reduce((sum, { n }) => sum + (heights.get(n.id) ?? 0), 0) + BRANCH_GAP * (list.length - 1)
    let top = -total / 2
    for (const { n, branch } of list) {
      const h = heights.get(n.id) ?? 0
      place(n, side, (side * root.w) / 2 + side * H_GAP, top + h / 2, 1, branch, ROOT_ID)
      top += h + BRANCH_GAP
    }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of order) {
    minX = Math.min(minX, p.x - p.w / 2)
    maxX = Math.max(maxX, p.x + p.w / 2)
    minY = Math.min(minY, p.y - p.h / 2)
    maxY = Math.max(maxY, p.y + p.h / 2)
  }
  return { nodes: placed, order, bounds: { minX, minY, maxX, maxY } }
}

/** The line from an idea's parent to it: out of the parent's outer edge, into the idea's inner edge. */
export function edgePath(parent: Placed, child: Placed): string {
  const side = child.side || 1
  const x1 = parent.x + (side * parent.w) / 2
  const y1 = parent.y
  const x2 = child.x - (side * child.w) / 2
  const y2 = child.y
  const mid = (x1 + x2) / 2
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`
}

export type Direction = 'up' | 'down' | 'left' | 'right'

/**
 * The idea an arrow key goes to: outwards to the middle branch, inwards to the
 * parent, and up or down to the nearest idea on the same side and level.
 */
export function neighbour(layout: Layout, id: string, dir: Direction): string | null {
  const at = layout.nodes.get(id)
  if (!at) return null
  const nearestY = (ids: string[]) => {
    let best: Placed | null = null
    for (const cid of ids) {
      const c = layout.nodes.get(cid)
      if (c && (!best || Math.abs(c.y - at.y) < Math.abs(best.y - at.y))) best = c
    }
    return best?.id ?? null
  }
  if (dir === 'left' || dir === 'right') {
    const way = dir === 'right' ? 1 : -1
    if (at.side === 0) return nearestY(at.childIds.filter((cid) => layout.nodes.get(cid)?.side === way))
    if (at.side === way) return nearestY(at.childIds)
    return at.parentId
  }
  const way = dir === 'down' ? 1 : -1
  let best: Placed | null = null
  for (const p of layout.order) {
    if (p.side !== at.side || p.depth !== at.depth || p.id === id) continue
    const dy = (p.y - at.y) * way
    if (dy <= 0) continue
    if (!best || dy < (best.y - at.y) * way) best = p
  }
  return best?.id ?? null
}
