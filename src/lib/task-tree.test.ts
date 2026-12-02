import { describe, expect, it } from 'vitest'
import { ancestorsOf, subtreeIds } from './project-tree'
import { buildTaskTree } from './task-tree'
import type { Task } from './types'

const task = (id: string, parentId: string | null = null): Task => ({
  id,
  projectId: null,
  parentId,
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
})

const ids = (tasks: Task[]) => tasks.map((t) => t.id)

const outline = (rows: { project: Task; depth: number }[]) =>
  rows.map((r) => `${'-'.repeat(r.depth)}${r.project.id}`)

describe('buildTaskTree', () => {
  it('nests sub-tasks at any depth, siblings in input order', () => {
    // A › B › C and A › D, with E on its own, handed over out of tree order.
    const tree = buildTaskTree([task('A'), task('B', 'A'), task('E'), task('C', 'B'), task('D', 'A')])

    expect(outline(tree.rows)).toEqual(['A', '-B', '--C', '-D', 'E'])
    expect(ids(tree.topLevel)).toEqual(['A', 'E'])
    expect(ids(tree.childrenByParent.get('A')!)).toEqual(['B', 'D'])
    expect(ids(tree.childrenByParent.get('B')!)).toEqual(['C'])
    expect(subtreeIds(tree, 'A')).toEqual(new Set(['A', 'B', 'C', 'D']))
    expect(ids(ancestorsOf(tree, 'C'))).toEqual(['A', 'B'])
  })

  it('lifts a task whose parent is missing to the top level, sub-tasks and all', () => {
    const tree = buildTaskTree([task('A'), task('B', 'gone'), task('C', 'B')])

    expect(outline(tree.rows)).toEqual(['A', 'B', '-C'])
    expect(ids(tree.topLevel)).toEqual(['A', 'B'])
  })

  it('lists each task in a cycle once instead of hiding it', () => {
    const tree = buildTaskTree([task('A', 'B'), task('B', 'A'), task('C')])

    expect(outline(tree.rows)).toEqual(['C', 'A', '-B'])
    expect(ids(tree.topLevel)).toEqual(['C', 'A'])
    expect(tree.all).toHaveLength(3)
  })
})
