// A mindmap as data: its title (the idea in the centre) and the ideas that
// branch off it, each with its own branches, as deep as you like. Pure, shared
// by the server (checks, MCP edits) and the app (the canvas, its pad).
//
// The whole map is one document. The app saves it whole and the last save wins,
// like a notebook's page, so it travels as one canonical JSON string
// (serializeDoc): two copies of the same map are the same string.

export interface MindNode {
  id: string
  text: string
  children: MindNode[]
  /** Its branches are folded away on the canvas. */
  collapsed?: boolean
}

export interface MindmapDoc {
  title: string
  nodes: MindNode[]
}

/** The centre idea's id on the canvas and in MCP edits: the title. */
export const ROOT_ID = 'root'

export const UNTITLED_MAP = 'Untitled'

export const NODE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/

/** A fresh idea's id. */
export function newNodeId(): string {
  return `n_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
}

/** A mindmap's name: its title, or Untitled. */
export function mindmapName(title: string): string {
  return title.trim() || UNTITLED_MAP
}

/** One idea's text on one line, without the spaces around it. */
export function tidyText(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** The same ideas with their keys in one order and nothing left at its default. */
export function normalizeNodes(nodes: readonly MindNode[]): MindNode[] {
  return nodes.map((n) => {
    const out: MindNode = { id: n.id, text: n.text, children: normalizeNodes(n.children ?? []) }
    if (n.collapsed && out.children.length) out.collapsed = true
    return out
  })
}

export function serializeDoc(doc: MindmapDoc): string {
  return JSON.stringify({ title: doc.title, nodes: normalizeNodes(doc.nodes) })
}

const EMPTY: MindmapDoc = { title: '', nodes: [] }

/** A document back from its string. Anything unreadable reads as an empty map. */
export function parseDoc(text: string): MindmapDoc {
  if (!text) return EMPTY
  try {
    const raw = JSON.parse(text) as Partial<MindmapDoc>
    return { title: typeof raw.title === 'string' ? raw.title : '', nodes: Array.isArray(raw.nodes) ? raw.nodes : [] }
  } catch {
    return EMPTY
  }
}

export function countNodes(nodes: readonly MindNode[]): number {
  let n = 0
  for (const node of nodes) n += 1 + countNodes(node.children)
  return n
}

/** How many levels below the title the deepest idea sits (0 for none). */
export function depthOf(nodes: readonly MindNode[]): number {
  let max = 0
  for (const node of nodes) max = Math.max(max, 1 + depthOf(node.children))
  return max
}

/** The first-level ideas in a line, for a list. */
export function mindmapPreview(nodes: readonly MindNode[], max = 120): string {
  const line = nodes
    .map((n) => tidyText(n.text))
    .filter(Boolean)
    .join(' · ')
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

export interface Found {
  node: MindNode
  /** ROOT_ID for a first-level idea. */
  parentId: string
  siblings: readonly MindNode[]
  index: number
  /** 1 for a first-level idea. */
  depth: number
}

export function findNode(nodes: readonly MindNode[], id: string, parentId = ROOT_ID, depth = 1): Found | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    if (node.id === id) return { node, parentId, siblings: nodes, index, depth }
    const below = findNode(node.children, id, node.id, depth + 1)
    if (below) return below
  }
  return null
}

/** The ids of an idea and everything under it. */
export function subtreeIds(node: MindNode): string[] {
  return [node.id, ...node.children.flatMap(subtreeIds)]
}

/** The tree with one idea changed. Unchanged branches keep their identity. */
export function updateNode(nodes: MindNode[], id: string, change: (node: MindNode) => MindNode): MindNode[] {
  let hit = false
  const next = nodes.map((n) => {
    if (hit) return n
    if (n.id === id) {
      hit = true
      return change(n)
    }
    const children = updateNode(n.children, id, change)
    if (children === n.children) return n
    hit = true
    return { ...n, children }
  })
  return hit ? next : nodes
}

/** The tree with `node` under `parentId` (ROOT_ID for the first level), at `index` or last. */
export function insertNode(nodes: MindNode[], parentId: string, node: MindNode, index?: number): MindNode[] {
  const place = (list: MindNode[]) => {
    const at = index === undefined ? list.length : Math.max(0, Math.min(index, list.length))
    return [...list.slice(0, at), node, ...list.slice(at)]
  }
  if (parentId === ROOT_ID) return place(nodes)
  // A branch that gets something new opens, so you see it land.
  return updateNode(nodes, parentId, (p) => ({ ...p, collapsed: undefined, children: place(p.children) }))
}

/** The tree without the idea and everything under it. */
export function removeNode(nodes: MindNode[], id: string): MindNode[] {
  let hit = false
  const walk = (list: MindNode[]): MindNode[] => {
    const at = list.findIndex((n) => n.id === id)
    if (at !== -1) {
      hit = true
      return [...list.slice(0, at), ...list.slice(at + 1)]
    }
    let changed = false
    const next = list.map((n) => {
      if (hit) return n
      const children = walk(n.children)
      if (children === n.children) return n
      changed = true
      return { ...n, children }
    })
    return changed ? next : list
  }
  const next = walk(nodes)
  return hit ? next : nodes
}

/**
 * The tree with an idea (and its branches) moved under `parentId`, at `index`
 * or last. Throws when it would go under itself.
 */
export function moveNode(nodes: MindNode[], id: string, parentId: string, index?: number): MindNode[] {
  const found = findNode(nodes, id)
  if (!found) throw new Error(`No idea with id ${id}.`)
  if (parentId !== ROOT_ID) {
    if (subtreeIds(found.node).includes(parentId)) throw new Error("An idea can't go under itself or its own branches.")
    if (!findNode(nodes, parentId)) throw new Error(`No idea with id ${parentId}.`)
  }
  return insertNode(removeNode(nodes, id), parentId, found.node, index)
}

/** The tree with an idea moved `delta` places among its siblings. */
export function shiftNode(nodes: MindNode[], id: string, delta: number): MindNode[] {
  const found = findNode(nodes, id)
  if (!found) return nodes
  const to = found.index + delta
  if (to < 0 || to >= found.siblings.length) return nodes
  return insertNode(removeNode(nodes, id), found.parentId, found.node, to)
}

// ---- Outlines ----
// The map as an indented list, which is how an agent reads and writes one:
// two spaces (or a tab) per level, each line one idea.

export function toOutline(nodes: readonly MindNode[], depth = 0): string {
  return nodes
    .map((n) => [`${'  '.repeat(depth)}- ${n.text}`, toOutline(n.children, depth + 1)].filter(Boolean).join('\n'))
    .join('\n')
}

/** An indented list as ideas. Markers (`-`, `*`, `+`, `1.`) are optional; blank lines are skipped. */
export function fromOutline(text: string, makeId: () => string = newNodeId): MindNode[] {
  const root: MindNode[] = []
  // What each open level holds, by its indent.
  const stack: { indent: number; children: MindNode[] }[] = [{ indent: -1, children: root }]
  for (const raw of text.split('\n')) {
    const expanded = raw.replace(/\t/g, '  ')
    const body = expanded.trimStart()
    const line = tidyText(body.replace(/^(?:[-*+]|\d+[.)])\s+/, ''))
    if (!line) continue
    const indent = expanded.length - body.length
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop()
    const node: MindNode = { id: makeId(), text: line, children: [] }
    stack[stack.length - 1].children.push(node)
    stack.push({ indent, children: node.children })
  }
  return root
}
