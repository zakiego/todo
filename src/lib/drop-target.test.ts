import { describe, expect, it } from 'vitest'
import { resolveDrop } from './drop-target'
import type { Task } from './types'

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  projectId: null,
  parentId: null,
  title: id,
  notes: '',
  dueDate: null,
  dueTime: null,
  dueWeek: null,
  priority: 'none',
  status: 'open',
  completed: false,
  completedAt: null,
  cancelledAt: null,
  cancelReason: null,
  position: 0,
  createdAt: 0,
  updatedAt: 0,
  tagIds: [],
  reminders: [],
  recurringId: null,
  subtaskTotal: 0,
  subtaskDone: 0,
  childTotal: 0,
  childDone: 0,
  linkCount: 0,
  links: [],
  blockedBy: [],
  blocks: [],
  blocked: false,
  related: [],
  ...over,
})

// A: loose. B: a parent with two children, C and D. G: C's own child. E: another
// loose top-level task. F: closed.
const A = task('A')
const B = task('B', { childTotal: 2 })
const C = task('C', { parentId: 'B', childTotal: 1 })
const D = task('D', { parentId: 'B' })
const G = task('G', { parentId: 'C' })
const E = task('E')
const F = task('F', { status: 'done', completed: true })
const byId = new Map([A, B, C, D, G, E, F].map((t) => [t.id, t]))

describe('resolveDrop', () => {
  it('has nothing to say with no row under the pointer', () => {
    expect(resolveDrop(A, undefined, byId)).toEqual({ target: null, reason: null })
  })

  it('refuses a task dropped on itself', () => {
    expect(resolveDrop(A, A, byId)).toEqual({ target: null, reason: 'self' })
  })

  it('nests under an open top-level task', () => {
    expect(resolveDrop(A, E, byId)).toEqual({ target: E, reason: null })
  })

  it('nests under the sub-task you drop it on, at any depth', () => {
    expect(resolveDrop(A, C, byId)).toEqual({ target: C, reason: null })
    expect(resolveDrop(A, G, byId)).toEqual({ target: G, reason: null })
  })

  it('leaves a sub-task where it is when dropped on its own parent', () => {
    expect(resolveDrop(C, B, byId)).toEqual({ target: null, reason: 'same-parent' })
  })

  it('nests a sub-task under a sibling, or re-parents it elsewhere', () => {
    expect(resolveDrop(D, C, byId)).toEqual({ target: C, reason: null })
    expect(resolveDrop(C, E, byId)).toEqual({ target: E, reason: null })
  })

  it('moves a task that has sub-tasks of its own', () => {
    expect(resolveDrop(B, E, byId)).toEqual({ target: E, reason: null })
  })

  it('refuses anything under the dragged task, at any depth', () => {
    expect(resolveDrop(B, C, byId)).toEqual({ target: null, reason: 'descendant' })
    expect(resolveDrop(B, G, byId)).toEqual({ target: null, reason: 'descendant' })
    expect(resolveDrop(C, G, byId)).toEqual({ target: null, reason: 'descendant' })
  })

  it('refuses a closed target', () => {
    expect(resolveDrop(A, F, byId)).toEqual({ target: null, reason: 'closed' })
  })

  it('stops walking up at a cycle', () => {
    // An Undo can leave two tasks under each other until the server refuses it.
    const X = task('X', { parentId: 'Y' })
    const Y = task('Y', { parentId: 'X' })
    const looped = new Map([A, X, Y].map((t) => [t.id, t]))

    expect(resolveDrop(A, X, looped)).toEqual({ target: X, reason: null })
    expect(resolveDrop(X, Y, looped)).toEqual({ target: null, reason: 'descendant' })
  })
})
