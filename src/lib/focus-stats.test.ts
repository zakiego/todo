import { describe, expect, it } from 'vitest'
import { dayOf, inHistory, lastSevenDays, secondsByDay, streak, streakLabel, taskFocus, topTasks } from './focus-stats'
import type { FocusSession, FocusTask } from './types'

// Local wall-clock instants, so the day boundaries hold in any timezone.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 8, day, hour, minute).getTime()
const NOW = at(22, 18)

const on = (...ids: string[]): { tasks: FocusTask[] } => ({ tasks: ids.map((id) => ({ id, title: id })) })

let seq = 0
function ended(start: number, minutes: number, fields: Partial<FocusSession> = {}): FocusSession {
  return {
    id: `focus_${++seq}`,
    tasks: [],
    label: '',
    kind: 'focus',
    mode: 'timer',
    status: 'completed',
    plannedSeconds: minutes * 60,
    startedAt: start,
    pausedAt: null,
    pausedSeconds: 0,
    endedAt: start + minutes * 60_000,
    focusedSeconds: minutes * 60,
    notes: '',
    ...fields,
  }
}

describe('secondsByDay', () => {
  it('puts a session on the day it started, past midnight included', () => {
    const late = ended(at(21, 23, 50), 30)
    const byDay = secondsByDay([late, ended(at(22, 9), 25)], NOW)
    expect(byDay.get(dayOf(at(21, 12)))).toBe(30 * 60)
    expect(byDay.get(dayOf(at(22, 12)))).toBe(25 * 60)
  })

  it('counts a live session so far, and never a break', () => {
    const live = ended(at(22, 17, 50), 25, { status: 'running', endedAt: null, focusedSeconds: 0 })
    const brk = ended(at(22, 17, 30), 5, { kind: 'break' })
    expect(secondsByDay([live, brk], NOW).get(dayOf(NOW))).toBe(10 * 60)
  })
})

describe('lastSevenDays', () => {
  it('runs the week up to today, oldest first, empty days as zero', () => {
    const week = lastSevenDays(secondsByDay([ended(at(20, 10), 40)], NOW), dayOf(NOW))
    expect(week.map((d) => d.day)).toEqual([16, 17, 18, 19, 20, 21, 22].map((d) => dayOf(at(d, 12))))
    expect(week.map((d) => d.seconds)).toEqual([0, 0, 0, 0, 2400, 0, 0])
  })
})

describe('streak', () => {
  const goal = 60 * 60
  const days = (entries: [number, number][]) =>
    new Map(entries.map(([day, minutes]) => [dayOf(at(day, 12)), minutes * 60]))
  const today = dayOf(NOW)

  it('counts the days in a row that met the goal', () => {
    expect(streak(days([[19, 60], [20, 90], [21, 61]]), today, goal)).toBe(3)
  })

  it("adds today once it's met, and doesn't break on it before it's over", () => {
    const run = days([[20, 60], [21, 60]])
    expect(streak(run, today, goal)).toBe(2)
    expect(streak(new Map([...run, [today, 30 * 60]]), today, goal)).toBe(2)
    expect(streak(new Map([...run, [today, 60 * 60]]), today, goal)).toBe(3)
  })

  it('stops at a day that fell short', () => {
    expect(streak(days([[18, 90], [19, 30], [20, 90], [21, 90]]), today, goal)).toBe(2)
    expect(streak(days([[20, 90]]), today, goal)).toBe(0)
  })
})

describe('where the time went', () => {
  it('adds up each task, most first, and keeps to the window', () => {
    const sessions = [
      ended(at(22, 9), 25, { tasks: [{ id: 'task_a', title: 'Write' }] }),
      ended(at(22, 10), 55, { tasks: [{ id: 'task_b', title: 'Plan' }] }),
      ended(at(21, 9), 25, { tasks: [{ id: 'task_a', title: 'Write (old title)' }] }),
      ended(at(10, 9), 300, { tasks: [{ id: 'task_c', title: 'Long ago' }] }),
    ]
    const top = topTasks(sessions, at(16, 0), NOW)
    expect(top).toEqual([
      { taskId: 'task_b', label: 'Plan', seconds: 3300, sessions: 1 },
      { taskId: 'task_a', label: 'Write', seconds: 3000, sessions: 2 },
    ])
  })

  it('counts a session on several tasks in full for each of them', () => {
    const top = topTasks([ended(at(22, 9), 25, on('task_a', 'task_b')), ended(at(22, 10), 10, on('task_b'))], at(16, 0), NOW)
    expect(top).toEqual([
      { taskId: 'task_b', label: 'task_b', seconds: 2100, sessions: 2 },
      { taskId: 'task_a', label: 'task_a', seconds: 1500, sessions: 1 },
    ])
  })

  it('groups free labels by their words and leaves out sessions with neither', () => {
    const top = topTasks(
      [ended(at(22, 9), 20, { label: 'Reading' }), ended(at(22, 10), 20, { label: ' reading ' }), ended(at(22, 11), 20)],
      at(16, 0),
      NOW,
    )
    expect(top).toEqual([{ taskId: null, label: 'Reading', seconds: 2400, sessions: 2 }])
  })

  it('caps the list', () => {
    const many = ['a', 'b', 'c', 'd'].map((id, i) => ended(at(22, 9 + i), 10 + i, on(`task_${id}`)))
    expect(topTasks(many, at(16, 0), NOW).map((t) => t.taskId)).toEqual(['task_d', 'task_c', 'task_b'])
  })

  it("totals one task's focus for its editor", () => {
    const sessions = [
      ended(at(22, 9), 25, on('task_a')),
      ended(at(21, 9), 50, on('task_b', 'task_a')),
      ended(at(21, 10), 5, { ...on('task_a'), kind: 'break' }),
      ended(at(21, 11), 30, on('task_b')),
    ]
    expect(taskFocus(sessions, 'task_a', NOW)).toEqual({ seconds: 75 * 60, sessions: 2 })
  })
})

describe('streakLabel', () => {
  it('says days, and stops claiming an exact count where the sessions run out', () => {
    expect(streakLabel(0)).toBe('0 days')
    expect(streakLabel(1)).toBe('1 day')
    expect(streakLabel(58)).toBe('58 days')
    expect(streakLabel(59)).toBe('60+ days')
    expect(streakLabel(60)).toBe('60+ days')
  })
})

describe('inHistory', () => {
  const timer = (notes = '') => ended(at(22, 9), 10, { kind: 'timer', notes })

  it('lists finished focus sessions in Focus, and Timer runs only when they took notes', () => {
    expect(inHistory(ended(at(22, 9), 25), 'focus')).toBe(true)
    expect(inHistory(timer('call the bank'), 'focus')).toBe(true)
    expect(inHistory(timer(), 'focus')).toBe(false)
    expect(inHistory(timer('  '), 'focus')).toBe(false)
  })

  it('lists every finished Timer run in the Timer, and nothing else', () => {
    expect(inHistory(timer(), 'timer')).toBe(true)
    expect(inHistory(timer('call the bank'), 'timer')).toBe(true)
    expect(inHistory(ended(at(22, 9), 25), 'timer')).toBe(false)
  })

  it('leaves out breaks and anything still live', () => {
    expect(inHistory(ended(at(22, 9), 5, { kind: 'break' }), 'focus')).toBe(false)
    expect(inHistory(ended(at(22, 9), 5, { endedAt: null, status: 'running' }), 'focus')).toBe(false)
    expect(inHistory(ended(at(22, 9), 5, { kind: 'timer', endedAt: null }), 'timer')).toBe(false)
  })
})

describe('secondsByDay for the Timer', () => {
  it("adds up the Timer's runs and nothing else", () => {
    const sessions = [ended(at(22, 9), 25), ended(at(22, 10), 10, { kind: 'timer' }), ended(at(21, 10), 3, { kind: 'timer' })]
    const byDay = secondsByDay(sessions, NOW, 'timer')
    expect(byDay.get(dayOf(at(22, 0)))).toBe(10 * 60)
    expect(byDay.get(dayOf(at(21, 0)))).toBe(3 * 60)
  })
})
