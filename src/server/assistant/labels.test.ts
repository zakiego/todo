import { describe, expect, it } from 'vitest'
import { TOOLS } from '../mcp/tools'
import { askLabel, doneLabel, quoted, runningLabel, touchedTaskIds } from './labels'
import { callPolicy, CONFIRM_TOOLS, OUTBOUND_TOOLS, READ_ONLY_TOOLS } from './tools'

describe('tool chip labels', () => {
  it('name the task a call adds, while it runs and once it has', () => {
    expect(runningLabel('create_task', { title: 'Buy milk' })).toBe('Adding “Buy milk”')
    expect(doneLabel('create_task', { title: 'Buy milk' }, { id: 'task_1', title: 'Buy milk' })).toBe(
      'Added “Buy milk”',
    )
  })

  it('read the result when the input only has an id', () => {
    expect(doneLabel('update_task', { id: 'task_1' }, { id: 'task_1', title: 'Call Bayu' })).toBe('Updated “Call Bayu”')
    expect(doneLabel('complete_task', { id: 'task_1', status: 'cancelled' }, { title: 'Old plan' })).toBe(
      'Cancelled “Old plan”',
    )
    expect(doneLabel('complete_task', { id: 'task_1', completed: false }, { title: 'Again' })).toBe('Reopened “Again”')
  })

  it('count what a bulk call did, and what failed', () => {
    const result = { created: [{ id: 'task_1' }, { id: 'task_2' }], errors: [{ index: 2 }] }
    expect(runningLabel('bulk_create_tasks', { tasks: [{}, {}, {}] })).toBe('Adding 3 tasks')
    expect(doneLabel('bulk_create_tasks', {}, result)).toBe('Added 2 tasks (1 failed)')
    expect(doneLabel('list_tasks', {}, [{}])).toBe('Looked through 1 task')
  })

  it('say what a Focus or Timer call starts or does', () => {
    expect(runningLabel('start_focus', {})).toBe('Starting a 25 min focus session')
    expect(doneLabel('start_focus', { mode: 'stopwatch' }, {})).toBe('Started a stopwatch')
    expect(doneLabel('start_focus', { kind: 'break', minutes: 15 }, {})).toBe('Started a 15 min break')
    expect(runningLabel('start_timer', { minutes: 1, seconds: 30, label: 'Tea' })).toBe('Starting a 1 min 30 s timer for “Tea”')
    expect(doneLabel('timer_action', { action: 'add_minute' }, {})).toBe('Added a minute to your timer')
    expect(askLabel('focus_action', { action: 'pause' })).toBe('Pause your focus session')
    expect(doneLabel('list_timer_runs', {}, { count: 3, runs: [] })).toBe('Looked at 3 timer runs')
  })

  it('say how a notebook changes', () => {
    expect(runningLabel('update_notebook', { id: 'nb_a', edits: [] })).toBe('Editing a notebook')
    expect(doneLabel('update_notebook', { append: 'x' }, {})).toBe('Added to a notebook')
    expect(askLabel('update_notebook', { text: '' })).toBe('Rewrite a notebook')
    expect(askLabel('update_notebook', { title: 'Ideas' })).toBe('Rename a notebook')
  })

  it('say how a mindmap changes', () => {
    expect(runningLabel('update_mindmap', { id: 'mm_a', add: [] })).toBe('Adding to a mindmap')
    expect(doneLabel('update_mindmap', { remove: ['n_1'] }, {})).toBe('Edited a mindmap')
    expect(askLabel('update_mindmap', { outline: '' })).toBe('Rewrite a mindmap')
    expect(askLabel('update_mindmap', { title: 'Plan' })).toBe('Rename a mindmap')
  })

  it('falls back to words for a tool it does not know', () => {
    expect(runningLabel('list_widgets', {})).toBe('Running list widgets')
    expect(doneLabel('list_widgets', {}, null)).toBe('Ran list widgets')
  })

  it('keeps names to one short line', () => {
    expect(quoted('a\n  b')).toBe('“a b”')
    expect(quoted('x'.repeat(60))).toBe(`“${'x'.repeat(47)}…”`)
  })

  it('finds the tasks a call touched', () => {
    expect(touchedTaskIds('create_task', { id: 'task_1' })).toEqual(['task_1'])
    expect(touchedTaskIds('bulk_move_tasks', { moved: [{ id: 'task_1' }, { id: 'task_2' }] })).toEqual([
      'task_1',
      'task_2',
    ])
    expect(touchedTaskIds('list_tasks', [{ id: 'task_1' }])).toBeUndefined()
  })
})

describe('tool classes', () => {
  it('name only real tools, and never ask before a read', () => {
    const names = new Set(TOOLS.map((t) => t.name))
    for (const name of [...READ_ONLY_TOOLS, ...CONFIRM_TOOLS]) expect(names).toContain(name)
    for (const name of CONFIRM_TOOLS) expect(READ_ONLY_TOOLS.has(name)).toBe(false)
  })

  it('ask before every tool that deletes something', () => {
    const deletes = TOOLS.map((t) => t.name).filter((n) => /^(bulk_)?delete_/.test(n) && n !== 'delete_task_link')
    expect([...CONFIRM_TOOLS].sort()).toEqual(deletes.sort())
  })

  it('ask before every tool that makes the server fetch a URL', () => {
    const names = new Set(TOOLS.map((t) => t.name))
    for (const name of OUTBOUND_TOOLS) {
      expect(names).toContain(name)
      expect(READ_ONLY_TOOLS.has(name)).toBe(false)
      expect(CONFIRM_TOOLS.has(name)).toBe(false)
    }
    // A tool whose description says the server fetches something belongs here.
    const fetching = TOOLS.filter((t) => /fetched server-side/i.test(t.description)).map((t) => t.name)
    expect([...OUTBOUND_TOOLS].sort()).toEqual(fetching.sort())
  })

  it('label every tool', () => {
    for (const { name } of TOOLS) expect(runningLabel(name, {})).not.toBe(`Running ${name.replace(/_/g, ' ')}`)
  })

  it('ask about every change in plain words', () => {
    expect(askLabel('create_task', { title: 'Buy milk' })).toBe('Add “Buy milk”')
    expect(askLabel('create_recurring', { title: 'Gym' })).toBe('Set up “Gym”')
    expect(askLabel('complete_subtask', {})).toBe('Check off a checklist item')
    for (const { name } of TOOLS) {
      if (READ_ONLY_TOOLS.has(name)) continue
      expect(askLabel(name, {}).split(' ')[0]).not.toMatch(/ing$/)
    }
  })
})

describe('the permission a call runs under', () => {
  it('always runs a read', () => {
    for (const permission of ['read', 'ask', 'deletes', 'auto'] as const) {
      expect(callPolicy('list_tasks', permission)).toBe('run')
    }
  })

  it('turns every change down while the chat is read only', () => {
    expect(callPolicy('create_task', 'read')).toBe('refuse')
    expect(callPolicy('delete_task', 'read')).toBe('refuse')
  })

  it('asks before every change, only before deletes, or never', () => {
    expect([callPolicy('create_task', 'ask'), callPolicy('delete_task', 'ask')]).toEqual(['ask', 'ask'])
    expect([callPolicy('create_task', 'deletes'), callPolicy('delete_task', 'deletes')]).toEqual(['run', 'ask'])
    expect([callPolicy('create_task', 'auto'), callPolicy('delete_task', 'auto')]).toEqual(['run', 'run'])
  })

  it('asks before a link the server would fetch, unless the chat never asks', () => {
    expect(callPolicy('add_task_link', 'read')).toBe('refuse')
    expect(callPolicy('add_task_link', 'ask')).toBe('ask')
    expect(callPolicy('add_task_link', 'deletes')).toBe('ask')
    expect(callPolicy('add_task_link', 'auto')).toBe('run')
  })
})
