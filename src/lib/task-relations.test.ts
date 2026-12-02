import { describe, expect, it } from 'vitest'
import { isClosedStatus } from './constants'
import { deriveRelations } from './task-relations'
import type { Task, TaskStatus } from './types'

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

const withStatus = (status: TaskStatus) => ({ status, completed: isClosedStatus(status) })

const byId = (tasks: Task[]) => new Map(deriveRelations(tasks).map((t) => [t.id, t]))

describe('sub-tasks', () => {
  it('counts children, with cancelled ones as closed', () => {
    const out = byId([
      task('parent'),
      task('a', { parentId: 'parent' }),
      task('b', { parentId: 'parent', ...withStatus('done') }),
      task('c', { parentId: 'parent', ...withStatus('cancelled') }),
    ])

    expect(out.get('parent')!.childTotal).toBe(3)
    expect(out.get('parent')!.childDone).toBe(2)
    expect(out.get('a')!.childTotal).toBe(0)
  })

  it("puts a sub-task in its parent's project", () => {
    // The parent moved; the child's own row hasn't caught up yet.
    const out = byId([task('parent', { projectId: 'proj_b' }), task('child', { parentId: 'parent', projectId: 'proj_a' })])

    expect(out.get('child')!.projectId).toBe('proj_b')
  })

  it("puts a sub-task at any depth in its top-level task's project", () => {
    // The top moved; neither row under it has caught up yet.
    const out = byId([
      task('top', { projectId: 'proj_b' }),
      task('child', { parentId: 'top', projectId: 'proj_a' }),
      task('grandchild', { parentId: 'child', projectId: 'proj_a' }),
    ])

    expect(out.get('child')!.projectId).toBe('proj_b')
    expect(out.get('grandchild')!.projectId).toBe('proj_b')
  })

  it('stops walking up at a cycle', () => {
    // An Undo can leave two tasks under each other until the server refuses it.
    const out = byId([
      task('a', { parentId: 'b', projectId: 'proj_a' }),
      task('b', { parentId: 'a', projectId: 'proj_b' }),
      task('c', { parentId: 'b', projectId: 'proj_c' }),
    ])

    expect(out.get('a')!.projectId).toBe('proj_a')
    expect(out.get('c')!.projectId).toBe('proj_b')
  })

  it('makes a child top-level when its parent is gone', () => {
    const out = byId([task('child', { parentId: 'deleted', projectId: 'proj_a', childTotal: 0 })])

    expect(out.get('child')!.parentId).toBeNull()
    expect(out.get('child')!.projectId).toBe('proj_a')
  })
})

describe('dependencies', () => {
  it('fills in blocks and blocked from the other side of the edge', () => {
    const out = byId([task('blocker'), task('waiting', { blockedBy: ['blocker'] })])

    expect(out.get('blocker')!.blocks).toEqual(['waiting'])
    expect(out.get('waiting')!.blocked).toBe(true)
  })

  it('stops blocking once the blocker is done or cancelled', () => {
    const out = byId([
      task('done', withStatus('done')),
      task('cancelled', withStatus('cancelled')),
      task('waiting', { blockedBy: ['done', 'cancelled'], blocked: true }),
    ])

    expect(out.get('waiting')!.blocked).toBe(false)
    expect(out.get('waiting')!.blockedBy).toEqual(['done', 'cancelled'])
  })

  it('keeps blocking while the blocker is only in progress', () => {
    const out = byId([
      task('blocker', withStatus('in_progress')),
      task('waiting', { blockedBy: ['blocker'] }),
    ])

    expect(out.get('waiting')!.blocked).toBe(true)
  })

  it('drops a blocker id that no longer exists', () => {
    const out = byId([task('waiting', { blockedBy: ['deleted'], blocked: true })])

    expect(out.get('waiting')!.blockedBy).toEqual([])
    expect(out.get('waiting')!.blocked).toBe(false)
  })

  it('still blocks on the open blocker when another one is gone', () => {
    const out = byId([task('open'), task('waiting', { blockedBy: ['deleted', 'open'] })])

    expect(out.get('waiting')!.blockedBy).toEqual(['open'])
    expect(out.get('waiting')!.blocked).toBe(true)
  })
})

describe('related', () => {
  it('drops a related id that no longer exists', () => {
    const out = byId([task('a', { related: ['deleted', 'b'] }), task('b', { related: ['a'] })])

    expect(out.get('a')!.related).toEqual(['b'])
    expect(out.get('b')!.related).toEqual(['a'])
  })

  it('leaves a link to a closed task, and blocks nothing', () => {
    const out = byId([task('a', { related: ['done'] }), task('done', { ...withStatus('done'), related: ['a'] })])

    expect(out.get('a')).toMatchObject({ related: ['done'], blocked: false, blockedBy: [], blocks: [] })
  })
})

it('returns rows that are already right unchanged', () => {
  const blocker = task('blocker', { blocks: ['waiting'], related: ['waiting'] })
  const waiting = task('waiting', { blockedBy: ['blocker'], blocked: true, related: ['blocker'] })
  const [a, b] = deriveRelations([blocker, waiting])

  expect(a).toBe(blocker)
  expect(b).toBe(waiting)
})

describe('openBlockers', () => {
  it('counts only the blockers still open', () => {
    const rows = deriveRelations([
      task('a', { blockedBy: ['b', 'c', 'd'] }),
      task('b', { status: 'done', completed: true }),
      task('c', { status: 'cancelled', completed: true }),
      task('d'),
    ])
    expect(rows[0]).toMatchObject({ blocked: true, openBlockers: 1 })
  })

  it('leaves a row with no open blockers as it was', () => {
    const row = task('a')
    expect(deriveRelations([row])[0]).toBe(row)
  })
})
