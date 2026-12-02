import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NEW_TASK_DRAFT,
  clearDrafts,
  draftOf,
  formValues,
  readDraft,
  readOpenEditor,
  restoreDraft,
  writeDraft,
  writeOpenEditor,
} from './task-drafts'
import type { Task } from './types'

function task(fields: Partial<Task> = {}): Task {
  return {
    id: 'task_1',
    title: 'Call mom',
    notes: '',
    dueDate: '2026-09-21',
    dueWeek: null,
    dueTime: null,
    priority: 'none',
    projectId: null,
    tagIds: [],
    reminders: [],
    ...fields,
  } as Task
}

describe('formValues', () => {
  it('starts a new task blank, with what the screen fills in', () => {
    expect(formValues(null, { dueDate: '2026-09-21', projectId: 'proj_1', tagIds: ['tag_1'] })).toMatchObject({
      title: '',
      dueDate: '2026-09-21',
      projectId: 'proj_1',
      tagIds: ['tag_1'],
      newTags: [],
      repeat: 'none',
      dismissed: [],
    })
  })

  it('starts an edit from the task', () => {
    expect(formValues(task({ priority: 'high', tagIds: ['tag_home'] }))).toMatchObject({
      title: 'Call mom',
      priority: 'high',
      tagIds: ['tag_home'],
    })
  })
})

describe('draftOf', () => {
  const blank = formValues(null)

  it('keeps a new task only once it has a title or notes', () => {
    expect(draftOf({ ...blank, priority: 'high' }, blank, true)).toBeNull()
    expect(draftOf({ ...blank, title: '   ' }, blank, true)).toBeNull()
    expect(draftOf({ ...blank, notes: 'milk, eggs' }, blank, true)).toMatchObject({ notes: 'milk, eggs' })
  })

  it('keeps the whole form of a new task', () => {
    const values = {
      ...blank,
      title: 'Buy milk',
      dueDate: '2026-09-22',
      tagIds: ['tag_new'],
      newTags: [{ id: 'tag_new', name: 'errand', projectId: null }],
    }
    expect(draftOf(values, blank, true)).toEqual(values)
  })

  it('keeps only the fields an edit changed', () => {
    const base = formValues(task())
    expect(draftOf(base, base, false)).toBeNull()
    expect(draftOf({ ...base, notes: 'Ask about Sunday', tagIds: ['tag_family'] }, base, false)).toEqual({
      notes: 'Ask about Sunday',
      tagIds: ['tag_family'],
    })
  })

  it('drops an edit that was put back the way it was', () => {
    const base = formValues(task({ tagIds: ['tag_a'] }))
    expect(draftOf({ ...base, tagIds: ['tag_a'] }, base, false)).toBeNull()
  })
})

describe('restoreDraft', () => {
  it('lays an edit over the task as it is now', () => {
    // The date moved elsewhere after the draft was kept; the draft only
    // touched the notes, so the new date stands.
    const now = formValues(task({ dueDate: '2026-09-25' }))
    const { values, restored } = restoreDraft(now, { notes: 'Ask about Sunday' }, false)
    expect(restored).toBe(true)
    expect(values).toMatchObject({ dueDate: '2026-09-25', notes: 'Ask about Sunday' })
  })

  it('brings nothing back once the task already says the same', () => {
    const now = formValues(task({ notes: 'Ask about Sunday' }))
    expect(restoreDraft(now, { notes: 'Ask about Sunday' }, false).restored).toBe(false)
  })

  it('brings a new task back whole', () => {
    const draft = { ...formValues(null), title: 'Buy milk', repeat: 'weekly' as const }
    const { values, restored } = restoreDraft(formValues(null, { projectId: 'proj_2' }), draft, true)
    expect(restored).toBe(true)
    expect(values).toEqual(draft)
  })

  it('has nothing to bring back without a draft', () => {
    expect(restoreDraft(formValues(null), null, true).restored).toBe(false)
  })
})

describe('storage', () => {
  let items: Map<string, string>

  beforeEach(() => {
    items = new Map()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => items.get(k) ?? null,
        setItem: (k: string, v: string) => void items.set(k, v),
        removeItem: (k: string) => void items.delete(k),
      },
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps a draft per editor', () => {
    writeDraft('user_1', NEW_TASK_DRAFT, { title: 'Buy milk' })
    writeDraft('user_1', 'task_1', { notes: 'Ask about Sunday' })
    expect(readDraft('user_1', NEW_TASK_DRAFT)).toEqual({ title: 'Buy milk' })
    expect(readDraft('user_1', 'task_1')).toEqual({ notes: 'Ask about Sunday' })

    writeDraft('user_1', NEW_TASK_DRAFT, null)
    expect(readDraft('user_1', NEW_TASK_DRAFT)).toBeNull()
    expect(readDraft('user_1', 'task_1')).not.toBeNull()
  })

  it("doesn't show one account's drafts to another", () => {
    writeDraft('user_1', NEW_TASK_DRAFT, { title: 'Buy milk' })
    expect(readDraft('user_2', NEW_TASK_DRAFT)).toBeNull()
  })

  it('remembers the editor on screen', () => {
    writeOpenEditor('user_1', 'task_1')
    expect(readOpenEditor('user_1')).toBe('task_1')
    writeOpenEditor('user_1', null)
    expect(readOpenEditor('user_1')).toBeNull()
  })

  it('leaves nothing behind once every draft is gone', () => {
    writeOpenEditor('user_1', NEW_TASK_DRAFT)
    writeDraft('user_1', NEW_TASK_DRAFT, { title: 'Buy milk' })
    writeDraft('user_1', NEW_TASK_DRAFT, null)
    writeOpenEditor('user_1', null)
    expect(items.size).toBe(0)
  })

  it('lets go of a draft left for a month', () => {
    vi.useFakeTimers({ now: new Date('2026-09-01T00:00:00Z') })
    writeDraft('user_1', NEW_TASK_DRAFT, { title: 'Buy milk' })
    vi.setSystemTime(new Date('2026-10-02T00:00:00Z'))
    expect(readDraft('user_1', NEW_TASK_DRAFT)).toBeNull()
  })

  it('drops a stored field that no longer fits, and keeps the rest', () => {
    items.set(
      'todo:drafts',
      JSON.stringify({
        owner: 'user_1',
        open: null,
        drafts: {
          new: {
            savedAt: Date.now(),
            fields: {
              title: 'Buy milk',
              priority: 'urgent',
              tagIds: [1],
              newTags: [{ id: 'tag_1', name: 'x', projectId: null }],
              // A field from before tags were rows: no longer one of the form's.
              tags: ['errand'],
            },
          },
        },
      }),
    )
    expect(readDraft('user_1', NEW_TASK_DRAFT)).toEqual({
      title: 'Buy milk',
      newTags: [{ id: 'tag_1', name: 'x', projectId: null }],
    })
  })

  it('survives storage that is not JSON', () => {
    items.set('todo:drafts', '{')
    expect(readDraft('user_1', NEW_TASK_DRAFT)).toBeNull()
    writeDraft('user_1', NEW_TASK_DRAFT, { title: 'Buy milk' })
    expect(readDraft('user_1', NEW_TASK_DRAFT)).toEqual({ title: 'Buy milk' })
  })

  it('forgets everything on sign-out', () => {
    writeDraft('user_1', NEW_TASK_DRAFT, { title: 'Buy milk' })
    clearDrafts()
    expect(items.size).toBe(0)
  })
})
