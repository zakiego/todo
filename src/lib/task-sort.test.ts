import { describe, expect, it } from 'vitest'
import { compareTasks, makeTaskComparator } from './task-sort'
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

// The week of Mon Sep 21, 2026: a task on its Monday, one late on its Sunday,
// one planned for the week as a whole, then one the week after.
const tasks = [
  task('someday'),
  task('after', { dueDate: '2026-09-28' }),
  task('week', { dueWeek: '2026-09-21' }),
  task('sunday', { dueDate: '2026-09-27', dueTime: '18:00' }),
  task('monday', { dueDate: '2026-09-21' }),
]

const order = (compare: (a: Task, b: Task) => number) => [...tasks].sort(compare).map((t) => t.id)

describe('compareTasks', () => {
  it("sorts a week-level task after its week's dated tasks, before later ones", () => {
    expect(order(compareTasks)).toEqual(['monday', 'sunday', 'week', 'after', 'someday'])
  })
})

// What you're working on right now, plus something closed, on top of the set
// above: the tier check runs before any sort key.
const tiered = [
  ...tasks,
  task('started', { dueDate: '2026-10-05', status: 'in_progress' }),
  task('closed', { dueDate: '2026-09-20', status: 'done', completed: true }),
]

const tierOrder = (compare: (a: Task, b: Task) => number) => [...tiered].sort(compare).map((t) => t.id)

describe('makeTaskComparator', () => {
  it('sorts a week-level task as its Sunday by due date, either way round', () => {
    expect(order(makeTaskComparator('dueDate', 'asc'))).toEqual(['monday', 'sunday', 'week', 'after', 'someday'])
    expect(order(makeTaskComparator('dueDate', 'desc'))).toEqual(['after', 'week', 'sunday', 'monday', 'someday'])
  })
})

describe('in-progress tier', () => {
  it('floats an in-progress task to the top of the default order, closed last', () => {
    expect(tierOrder(compareTasks)).toEqual(['started', 'monday', 'sunday', 'week', 'after', 'someday', 'closed'])
  })

  it('keeps it on top whatever the sort key', () => {
    expect(tierOrder(makeTaskComparator('title', 'asc'))[0]).toBe('started')
    expect(tierOrder(makeTaskComparator('priority', 'desc'))[0]).toBe('started')
    expect(tierOrder(makeTaskComparator('dueDate', 'desc'))[0]).toBe('started')
    // Closed still sinks, whichever key is picked.
    expect(tierOrder(makeTaskComparator('title', 'asc')).at(-1)).toBe('closed')
  })
})
