import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COLLAPSE_TIMEOUT_MS,
  GRACE_MS,
  finishCollapse,
  forgetCompleted,
  getCompleted,
  markCompleted,
  subscribeCompleted,
  withGrace,
} from './recently-completed'
import type { Grace } from './recently-completed'
import type { Task, TaskStatus } from './types'

function task(id: string, fields: Partial<Task> = {}): Task {
  return { id, completed: false, dueDate: null, ...fields } as Task
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  for (const id of getCompleted().keys()) forgetCompleted(id)
  vi.useRealTimers()
})

describe('grace period', () => {
  it('shows a ticked task, then collapses it, then lets it go', () => {
    markCompleted('a', 'open')
    expect(getCompleted().get('a')).toEqual({ phase: 'shown', from: 'open' })

    vi.advanceTimersByTime(GRACE_MS)
    expect(getCompleted().get('a')).toEqual({ phase: 'leaving', from: 'open' })

    vi.advanceTimersByTime(COLLAPSE_TIMEOUT_MS)
    expect(getCompleted().has('a')).toBe(false)
  })

  it('lets it go as soon as the row has folded, and not before', () => {
    markCompleted('a', 'open')
    finishCollapse('a')
    expect(getCompleted().get('a')?.phase).toBe('shown')

    vi.advanceTimersByTime(GRACE_MS)
    finishCollapse('a')
    expect(getCompleted().has('a')).toBe(false)
  })

  it('remembers the status the tick replaced, through both phases', () => {
    markCompleted('a', 'in_progress')
    expect(getCompleted().get('a')!.from).toBe('in_progress')
    vi.advanceTimersByTime(GRACE_MS)
    expect(getCompleted().get('a')!.from).toBe('in_progress')
  })

  it('stops the countdown when the task is reopened', () => {
    markCompleted('a', 'open')
    forgetCompleted('a')
    vi.advanceTimersByTime(GRACE_MS + COLLAPSE_TIMEOUT_MS)
    expect(getCompleted().has('a')).toBe(false)
  })

  it('restarts the countdown when the same task is ticked again', () => {
    markCompleted('a', 'open')
    vi.advanceTimersByTime(GRACE_MS - 100)
    markCompleted('a', 'open')
    vi.advanceTimersByTime(200)
    expect(getCompleted().get('a')!.phase).toBe('shown')
  })

  it('tells subscribers about every phase change', () => {
    const seen: string[] = []
    const stop = subscribeCompleted(() => seen.push(getCompleted().get('a')?.phase ?? 'gone'))
    markCompleted('a', 'open')
    vi.advanceTimersByTime(GRACE_MS + COLLAPSE_TIMEOUT_MS)
    stop()
    expect(seen).toEqual(['shown', 'leaving', 'gone'])
  })
})

describe('withGrace', () => {
  const tasks = [
    task('open'),
    task('done-now', { completed: true }),
    task('done-leaving', { completed: true }),
    task('done-long-ago', { completed: true }),
    task('elsewhere', { completed: true, dueDate: '2026-01-01' }),
  ]
  const recent = new Map<string, Grace>([
    ['done-now', { phase: 'shown', from: 'open' }],
    ['done-leaving', { phase: 'leaving', from: 'open' }],
    ['elsewhere', { phase: 'shown', from: 'open' }],
  ])
  const belongs = (t: Task) => t.dueDate === null

  it('lets just-ticked tasks back in and marks the collapsing ones', () => {
    const { list, leaving } = withGrace(tasks, belongs, recent)
    expect(list.map((t) => t.id)).toEqual(['open', 'done-now', 'done-leaving'])
    expect([...leaving]).toEqual(['done-leaving'])
  })

  it("never shows a ticked task on a screen it doesn't belong to", () => {
    const { list } = withGrace(tasks, belongs, recent)
    expect(list.some((t) => t.id === 'elsewhere')).toBe(false)
  })

  it("doesn't collapse a closed task the screen keeps anyway", () => {
    const { list, leaving } = withGrace(tasks, belongs, recent, () => true)
    expect(list.map((t) => t.id)).toEqual(['open', 'done-now', 'done-leaving', 'done-long-ago'])
    expect(leaving.size).toBe(0)
  })

  it('keeps a just-ticked task in the section it was ticked from', () => {
    // Ticked out of the In progress section: the row's status is 'done' now, so
    // only the remembered `from` can hold it there for the check animation.
    const ticked = task('was-working', { completed: true, status: 'done' })
    const working = new Map<string, Grace>([['was-working', { phase: 'shown', from: 'in_progress' }]])
    const inSection = (t: Task, from?: TaskStatus) => (from ?? t.status) === 'in_progress'

    const { list } = withGrace([ticked], inSection, working)
    expect(list.map((t) => t.id)).toEqual(['was-working'])
    // With no grace entry it's gone from the section, as it should be.
    expect(withGrace([ticked], inSection, new Map()).list).toEqual([])
  })
})
