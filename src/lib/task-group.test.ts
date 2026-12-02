import { describe, expect, it } from 'vitest'
import { buildProjectTree } from './project-tree'
import { groupStorageMode, groupTasks, isSubGrouped, subGroupKey } from './task-group'
import type { Project, Tag, Task } from './types'

const TODAY = '2026-09-21' // a Monday

const project = (id: string, name: string, over: Partial<Project> = {}): Project => ({
  id,
  parentId: null,
  name,
  color: 'blue',
  icon: '',
  archived: false,
  position: 0,
  activeCount: 0,
  ...over,
})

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

// Work › Design, then Home. Sidebar order is the order they're listed in.
const tree = buildProjectTree([
  project('work', 'Work'),
  project('design', 'Design', { parentId: 'work' }),
  project('home', 'Home'),
])

const tag = (id: string, projectId: string | null = null): Tag => ({
  id,
  projectId,
  name: id,
  color: 'green',
  createdAt: 0,
})

// Two universal tags, one each for Work and Design, and one whose project the
// tree doesn't hold (an archived one). Listed out of order on purpose.
const tags = new Map(
  [tag('waiting'), tag('ui', 'design'), tag('old', 'archived'), tag('bug', 'work'), tag('errand')].map(
    (t) => [t.id, t] as const,
  ),
)

const ctx = { today: TODAY, tree, tags }

// A compact shape of the result: "group > sub(task ids)".
const outline = (groups: ReturnType<typeof groupTasks>) =>
  groups.flatMap((g) =>
    g.subgroups
      ? g.subgroups.map((s) => `${g.key} > ${s.key}(${s.tasks.map((t) => t.id).join(',')})`)
      : [`${g.key}(${g.tasks.map((t) => t.id).join(',')})`],
  )

const sample = () => [
  task('a', { projectId: 'work', dueDate: TODAY }),
  task('b', { projectId: 'work', dueDate: '2026-09-23' }),
  task('c', { projectId: 'work', dueDate: TODAY, priority: 'high' }),
  task('d', { projectId: 'design', dueDate: '2026-09-23' }),
  task('e', { dueDate: '2026-09-18' }),
  task('f', { projectId: 'home' }),
]

describe('one level', () => {
  it('keeps the sidebar order, with the Inbox first', () => {
    expect(outline(groupTasks(sample(), 'project', 'none', ctx))).toEqual([
      'inbox(e)',
      'work(a,b,c)',
      'design(d)',
      'home(f)',
    ])
  })

  it('folds a task pointing at a missing project into the Inbox', () => {
    const out = groupTasks([task('x', { projectId: 'gone' })], 'project', 'none', ctx)
    expect(outline(out)).toEqual(['inbox(x)'])
  })

  it('sorts days ascending and parks the undated last', () => {
    expect(outline(groupTasks(sample(), 'date', 'none', ctx))).toEqual([
      '2026-09-18(e)',
      `${TODAY}(a,c)`,
      '2026-09-23(b,d)',
      'none(f)',
    ])
  })

  it('heads a week ahead of the days it covers', () => {
    const out = groupTasks(
      [task('day', { dueDate: TODAY }), task('week', { dueWeek: TODAY })],
      'date',
      'none',
      ctx,
    )
    expect(outline(out)).toEqual([`week:${TODAY}(week)`, `${TODAY}(day)`])
  })
})

describe('header colors', () => {
  // A dot only ever shows a thing's own color, so the dots on a screen never
  // mean two things at once.
  const heads = (groups: ReturnType<typeof groupTasks>) =>
    groups.map((g) => ({ key: g.key, tone: g.tone, alert: g.alert ?? false }))

  it('gives a due bucket no dot, and turns only Overdue red', () => {
    const out = groupTasks(sample(), 'bucket', 'none', ctx)
    expect(out.every((g) => g.tone === undefined)).toBe(true)
    expect(out.filter((g) => g.alert).map((g) => g.key)).toEqual(['overdue'])
  })

  it('gives a day no dot, and turns a past day or ended week red', () => {
    const out = groupTasks(
      [...sample(), task('late', { dueWeek: '2026-09-14' }), task('soon', { dueWeek: '2026-09-28' })],
      'date',
      'none',
      ctx,
    )
    expect(out.every((g) => g.tone === undefined)).toBe(true)
    expect(out.filter((g) => g.alert).map((g) => g.key)).toEqual(['week:2026-09-14', '2026-09-18'])
  })

  it("dots a project with its own color and leaves the Inbox without one", () => {
    expect(heads(groupTasks(sample(), 'project', 'none', ctx)).slice(0, 2)).toEqual([
      { key: 'inbox', tone: undefined, alert: false },
      { key: 'work', tone: 'oklch(62% 0.15 250)', alert: false },
    ])
  })

  it('leaves No priority and No tag without a dot', () => {
    const byPriority = groupTasks(sample(), 'priority', 'none', ctx)
    expect(byPriority.find((g) => g.key === 'none')?.tone).toBeUndefined()
    expect(byPriority.find((g) => g.key === 'high')?.tone).toBe('var(--prio-high)')
    const byTag = groupTasks([task('x')], 'tag', 'none', ctx)
    expect(byTag.map((g) => g.tone)).toEqual([undefined])
  })
})

describe('by tag', () => {
  const tagged = () => [
    task('a', { projectId: 'work', tagIds: ['waiting', 'bug'] }),
    task('b', { tagIds: ['errand'] }),
    task('c'),
    task('d', { projectId: 'design', tagIds: ['ui'] }),
    task('e', { tagIds: ['gone'] }),
    task('f', { tagIds: ['old'] }),
  ]

  it('lists a task under each of its tags, in the Tags page order, with No tag last', () => {
    expect(outline(groupTasks(tagged(), 'tag', 'none', ctx))).toEqual([
      'errand(b)',
      'waiting(a)',
      'bug(a)',
      'ui(d)',
      'old(f)',
      'untagged(c,e)',
    ])
  })

  it('heads each section with the tag, and a project tag with its project', () => {
    const out = groupTasks(tagged(), 'tag', 'none', ctx)
    const head = (key: string) => out.find((g) => g.key === key)!
    expect(head('bug')).toMatchObject({ label: '#bug', meta: 'Work', tagId: 'bug' })
    expect(head('errand')).toMatchObject({ label: '#errand', tagId: 'errand' })
    expect(head('errand').meta).toBeUndefined()
    expect(head('old').meta).toBeUndefined()
    expect(head('untagged').label).toBe('No tag')
    expect(head('untagged').tagId).toBeUndefined()
  })

  it("leaves the project off its own tags on that project's page", () => {
    const out = groupTasks(tagged(), 'tag', 'none', { ...ctx, currentProjectId: 'work' })
    expect(out.find((g) => g.key === 'bug')!.meta).toBeUndefined()
    expect(out.find((g) => g.key === 'ui')!.meta).toBe('Design')
  })

  it('lists a task once per tag, however often the id repeats', () => {
    const out = groupTasks([task('x', { tagIds: ['errand', 'errand'] })], 'tag', 'none', ctx)
    expect(outline(out)).toEqual(['errand(x)'])
  })

  it('splits each project by tag, and each tag by project', () => {
    expect(outline(groupTasks(tagged(), 'project', 'tag', ctx))).toEqual([
      'inbox > errand(b)',
      'inbox > old(f)',
      'inbox > untagged(c,e)',
      'work > waiting(a)',
      'work > bug(a)',
      'design > ui(d)',
    ])
    expect(outline(groupTasks(tagged(), 'tag', 'project', ctx))).toEqual([
      'errand > inbox(b)',
      'waiting > work(a)',
      'bug > work(a)',
      'ui > design(d)',
      'old > inbox(f)',
      'untagged > inbox(c,e)',
    ])
  })
})

describe('two levels', () => {
  it('splits each project by date, the second axis keeping its own order', () => {
    expect(outline(groupTasks(sample(), 'project', 'date', ctx))).toEqual([
      'inbox > 2026-09-18(e)',
      `work > ${TODAY}(a,c)`,
      'work > 2026-09-23(b)',
      'design > 2026-09-23(d)',
      'home > none(f)',
    ])
  })

  it('splits each date by project', () => {
    expect(outline(groupTasks(sample(), 'date', 'project', ctx))).toEqual([
      '2026-09-18 > inbox(e)',
      `${TODAY} > work(a,c)`,
      '2026-09-23 > work(b)',
      '2026-09-23 > design(d)',
      'none > home(f)',
    ])
  })

  it('every task lands in exactly one sub-section', () => {
    const out = groupTasks(sample(), 'project', 'priority', ctx)
    const ids = out.flatMap((g) => g.subgroups!.flatMap((s) => s.tasks.map((t) => t.id)))
    expect(ids.sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })

  it('ignores a second level that splits on the axis already used', () => {
    expect(isSubGrouped('project', 'project')).toBe(false)
    expect(isSubGrouped('none', 'date')).toBe(false)
    expect(isSubGrouped('bucket', 'date')).toBe(true)
    expect(groupTasks(sample(), 'project', 'project', ctx).every((g) => !g.subgroups)).toBe(true)
  })

  it('keys collapsed state per combination, sub-sections under their group', () => {
    expect(groupStorageMode('project', 'none')).toBe('project')
    expect(groupStorageMode('project', 'date')).toBe('project>date')
    expect(subGroupKey('work', TODAY)).toBe(`work/${TODAY}`)
  })
})
