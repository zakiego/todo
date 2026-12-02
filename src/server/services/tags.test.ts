// Service tests for tags as rows: how a name finds its tag on a write, the
// filters and search that read them, and what renaming, merging, deleting a
// tag and deleting its project do to the tasks and rules that carry it.
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import type { DB } from '@/db'
import { createProject, deleteProject, updateProject } from './projects'
import { createRecurring, getRecurring, runRecurring, updateRecurring } from './recurring'
import { freshDb } from './test-db'
import * as tagsSvc from './tags'
import * as tasksSvc from './tasks'

const USER = 'user_test'

let db: DB
let widestQuery = 0
beforeEach(() => {
  widestQuery = 0
  db = freshDb((params) => {
    widestQuery = Math.max(widestQuery, params.length)
  })
})

const task = (title: string, fields: Partial<tasksSvc.TaskInput> = {}) =>
  tasksSvc.createTask(db, USER, { title, projectId: null, ...fields })
const allTags = () => tagsSvc.listTags(db, USER)
// Tasks and rules carry ids; the names read better in a test.
const namesOf = async (ids: string[]) => {
  const byId = new Map((await allTags()).map((t) => [t.id, t.name] as const))
  return ids.map((id) => byId.get(id))
}
const tagsOf = async (id: string) => namesOf((await tasksSvc.getTask(db, USER, id))!.tagIds)

// Every link points at a tag: the '' default is only ever a migration's.
async function expectNoBlankLinks() {
  const links = await db.select().from(schema.taskTags)
  expect(links.filter((l) => l.tagId === '')).toEqual([])
}

describe('tags on a task', () => {
  it('makes a universal tag for a new name and reuses it after', async () => {
    const a = await task('A', { tags: ['#Visit'] })
    const b = await task('B', { tags: ['visit', 'errand'] })

    expect(await namesOf(a.tagIds)).toEqual(['Visit'])
    expect(await namesOf(b.tagIds)).toEqual(['Visit', 'errand'])
    expect(b.tagIds[0]).toBe(a.tagIds[0])
    const tags = await allTags()
    expect(tags.map((t) => [t.name, t.projectId])).toEqual([
      ['errand', null],
      ['Visit', null],
    ])
    // New tags get a hue from their name; only backfilled ones are slate.
    expect(tags.every((t) => t.color !== 'slate')).toBe(true)
    await expectNoBlankLinks()
  })

  it("finds a name in the task's project, then the projects above it, then universal", async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const acme = await createProject(db, USER, { name: 'Acme', parentId: work.id })
    const home = await createProject(db, USER, { name: 'Home' })
    const workVisit = await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })
    const universal = await tagsSvc.createTag(db, USER, { name: 'visit' })

    expect((await task('In Acme', { projectId: acme.id, tags: ['visit'] })).tagIds).toEqual([workVisit.id])
    expect((await task('At home', { projectId: home.id, tags: ['visit'] })).tagIds).toEqual([universal.id])
    expect((await task('Inbox', { tags: ['VISIT'] })).tagIds).toEqual([universal.id])
  })

  it('leaves out tags of archived projects when resolving, as the app does', async () => {
    const old = await createProject(db, USER, { name: 'Old' })
    await tagsSvc.createTag(db, USER, { name: 'legacy', projectId: old.id })
    const child = await createProject(db, USER, { name: 'Child', parentId: old.id })
    await updateProject(db, USER, { id: old.id, archived: true })

    const t = await task('In child', { projectId: child.id, tags: ['legacy'] })
    const made = (await allTags()).find((x) => x.id === t.tagIds[0])!
    expect(made.projectId).toBeNull()
  })

  it('keeps a tag the task already carries over a nearer one by the same name', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const universal = await tagsSvc.createTag(db, USER, { name: 'visit' })
    const t = await task('T', { tagIds: [universal.id] })
    await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })

    const moved = await tasksSvc.updateTask(db, USER, { id: t.id, projectId: work.id, tags: ['visit', 'new'] })
    expect(moved.tagIds[0]).toBe(universal.id)
    expect(await namesOf(moved.tagIds)).toEqual(['visit', 'new'])
  })

  it('adds and removes by name, and removing never makes a tag', async () => {
    const t = await task('T', { tags: ['a', 'b'] })
    const after = await tasksSvc.updateTask(db, USER, { id: t.id, addTags: ['c', 'A'], removeTags: ['B', 'ghost'] })

    expect(await namesOf(after.tagIds)).toEqual(['a', 'c'])
    expect((await allTags()).map((x) => x.name)).toEqual(['a', 'b', 'c'])
  })

  it('drops ids that are not your tags instead of failing', async () => {
    const theirs = await tagsSvc.createTag(db, 'someone_else', { name: 'theirs' })
    const mine = await tagsSvc.createTag(db, USER, { name: 'mine' })
    const t = await task('T', { tagIds: [mine.id, theirs.id, 'tag_missing', mine.id] })

    expect(t.tagIds).toEqual([mine.id])
    const updated = await tasksSvc.updateTask(db, USER, { id: t.id, tagIds: ['tag_gone'] })
    expect(updated.tagIds).toEqual([])
  })

  it('refuses a blank or overlong name', async () => {
    await expect(task('T', { tags: ['#'] })).rejects.toThrow('1 to 30 characters')
    await expect(task('T', { tags: ['x'.repeat(31)] })).rejects.toThrow('1 to 30 characters')
  })
})

describe('finding tasks by tag', () => {
  it('matches a name in any scope, or an id, with any or all', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const workVisit = await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })
    await task('Universal visit', { tags: ['visit'] })
    await task('Work visit', { projectId: work.id, tagIds: [workVisit.id] })
    await task('Visit and call', { tags: ['visit', 'call'] })
    await task('Call', { tags: ['call'] })

    const titles = async (filter: tasksSvc.TaskFilter) =>
      (await tasksSvc.listTasks(db, USER, filter)).map((t) => t.title).sort()

    expect(await titles({ tags: ['#Visit'] })).toEqual(['Universal visit', 'Visit and call', 'Work visit'])
    expect(await titles({ tagIds: [workVisit.id] })).toEqual(['Work visit'])
    // "all" counts names, so two tags called visit don't make up for a missing call.
    expect(await titles({ tags: ['visit', 'call'], tagMode: 'all' })).toEqual(['Visit and call'])
    expect(await titles({ tags: ['visit', 'call'] })).toHaveLength(4)
    expect(await titles({ tags: ['nothing'] })).toEqual([])
  })

  it("searches tag names too, with or without the #", async () => {
    await task('Plain', { tags: ['input'] })
    await task('Other')

    expect((await tasksSvc.listTasks(db, USER, { search: '#inp' })).map((t) => t.title)).toEqual(['Plain'])
    expect((await tasksSvc.listTasks(db, USER, { search: 'nput' })).map((t) => t.title)).toEqual(['Plain'])
  })

  it("stays under D1's bound-parameter cap with a long tag list", async () => {
    const names = Array.from({ length: 120 }, (_, i) => `t${i}`)
    await task('Many', { tags: names.slice(0, 30) })
    widestQuery = 0
    await tasksSvc.listTasks(db, USER, { tags: names, tagMode: 'all' })
    expect(widestQuery).toBeLessThanOrEqual(100)
  })
})

describe('managing tags', () => {
  it('creates several at once, and a retried create comes back as it was', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const input = [
      { id: 'tag_a', name: 'visit', projectId: work.id },
      { id: 'tag_b', name: 'visit', color: 'rose' },
    ]
    const first = await tagsSvc.createTags(db, USER, input)
    const again = await tagsSvc.createTags(db, USER, input)

    expect(again).toEqual(first)
    expect(first.map((t) => [t.id, t.projectId, t.color])).toEqual([
      ['tag_a', work.id, first[0].color],
      ['tag_b', null, 'rose'],
    ])
    expect(await allTags()).toHaveLength(2)
  })

  it('refuses a name its scope already has', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })
    const universal = await tagsSvc.createTag(db, USER, { name: 'Visit' })

    await expect(tagsSvc.createTag(db, USER, { name: 'VISIT', projectId: work.id })).rejects.toThrow(
      '#VISIT already exists in Work.',
    )
    await expect(tagsSvc.updateTag(db, USER, { id: universal.id, projectId: work.id })).rejects.toThrow(
      "There's already a #Visit in Work.",
    )
    await expect(tagsSvc.createTag(db, USER, { name: 'x', projectId: 'proj_missing' })).rejects.toThrow(
      'Project not found',
    )
  })

  it('renames, recolors and moves one row, and every task follows', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const t = await task('T', { tags: ['visit'] })

    const updated = await tagsSvc.updateTag(db, USER, {
      id: t.tagIds[0],
      name: '#Site visit',
      color: 'blue',
      projectId: work.id,
    })
    expect(updated).toMatchObject({ name: 'Site visit', color: 'blue', projectId: work.id })
    expect(await tagsOf(t.id)).toEqual(['Site visit'])
  })

  it('deleting a tag takes it off every task and rule, and leaves them be', async () => {
    const t = await task('T', { tags: ['a', 'b'] })
    const rule = await createRecurring(db, USER, {
      title: 'R',
      projectId: null,
      tags: ['a', 'b'],
      recurrence: { frequency: 'daily', interval: 1, startDate: '2026-09-22' },
    })
    const a = t.tagIds[0]

    expect(await tagsSvc.deleteTag(db, USER, a)).toEqual({ id: a, tag: 'a', removedFrom: 1 })
    expect(await tagsOf(t.id)).toEqual(['b'])
    const [row] = await db.select().from(schema.recurringRules).where(eq(schema.recurringRules.id, rule.id))
    expect(JSON.parse(row.tagIds)).toEqual([t.tagIds[1]])
  })

  it("rename_tag merges into a name its scope already has", async () => {
    const both = await task('Both', { tags: ['todo', 'to-do'] })
    const one = await task('One', { tags: ['to-do'] })
    const rule = await createRecurring(db, USER, {
      title: 'R',
      projectId: null,
      tags: ['to-do'],
      recurrence: { frequency: 'daily', interval: 1, startDate: '2026-09-22' },
    })

    const res = await tagsSvc.renameTag(db, USER, 'to-do', 'Todo')
    expect(res).toEqual({ id: both.tagIds[0], tag: 'todo', tasksAffected: 2, merged: true })
    expect(await tagsOf(both.id)).toEqual(['todo'])
    expect(await tagsOf(one.id)).toEqual(['todo'])
    expect(await namesOf((await getRecurring(db, USER, rule.id))!.tagIds)).toEqual(['todo'])
    expect((await allTags()).map((t) => t.name)).toEqual(['todo'])
    await expectNoBlankLinks()
  })

  it('asks for the id when a name is a tag in more than one scope', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    await tagsSvc.createTag(db, USER, { name: 'visit' })
    await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })

    await expect(tagsSvc.renameTag(db, USER, 'visit', 'trip')).rejects.toThrow('in more than one scope')
    await expect(tagsSvc.deleteTagByName(db, USER, 'visit')).rejects.toThrow('Delete it by id')
    await expect(tagsSvc.deleteTagByName(db, USER, 'nope')).rejects.toThrow('No tag named #nope')
  })

  it('counts the tasks on each tag, open ones apart', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const scoped = await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })
    const done = await task('Done', { tagIds: [scoped.id] })
    await tasksSvc.setStatus(db, USER, done.id, 'done')
    await task('Open', { tagIds: [scoped.id] })
    await task('Other', { tags: ['errand'] })

    const listed = await tagsSvc.listTagsWithCounts(db, USER)
    expect(listed.map((t) => [t.name, t.projectName, t.count, t.openCount])).toEqual([
      ['visit', 'Work', 2, 1],
      ['errand', null, 1, 1],
    ])
  })
})

describe("deleting a tag's project", () => {
  it('moves its tags up a level, merging into a name already there', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const acme = await createProject(db, USER, { name: 'Acme', parentId: work.id })
    const workVisit = await tagsSvc.createTag(db, USER, { name: 'visit', projectId: work.id })
    const acmeVisit = await tagsSvc.createTag(db, USER, { name: 'Visit', projectId: acme.id })
    const invoice = await tagsSvc.createTag(db, USER, { name: 'invoice', projectId: acme.id })
    const t = await task('T', { projectId: acme.id, tagIds: [acmeVisit.id, invoice.id, workVisit.id] })

    const res = await deleteProject(db, USER, acme.id)
    expect(res).toEqual({
      id: acme.id,
      tagMoves: [{ id: invoice.id, projectId: work.id }],
      tagMerges: [{ from: acmeVisit.id, into: workVisit.id }],
    })
    expect((await tasksSvc.getTask(db, USER, t.id))!.tagIds.sort()).toEqual([invoice.id, workVisit.id].sort())
    expect((await allTags()).map((x) => [x.name, x.projectId])).toEqual([
      ['invoice', work.id],
      ['visit', work.id],
    ])
  })

  it('makes a top-level project’s tags universal', async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const tag = await tagsSvc.createTag(db, USER, { name: 'standup', projectId: work.id })

    expect((await deleteProject(db, USER, work.id)).tagMoves).toEqual([{ id: tag.id, projectId: null }])
  })
})

describe('tags on a repeating rule', () => {
  it("resolves names against the rule's project and hands the ids to each occurrence", async () => {
    const work = await createProject(db, USER, { name: 'Work' })
    const standup = await tagsSvc.createTag(db, USER, { name: 'standup', projectId: work.id })
    const rule = await createRecurring(db, USER, {
      title: 'Standup',
      projectId: work.id,
      tags: ['standup', 'daily'],
      recurrence: { frequency: 'daily', interval: 1, startDate: '2026-09-22' },
    })
    expect(rule.tagIds[0]).toBe(standup.id)
    expect(await namesOf(rule.tagIds)).toEqual(['standup', 'daily'])

    // A tag deleted since just drops out of what the rule makes.
    await tagsSvc.deleteTag(db, USER, rule.tagIds[1])
    const { created } = await runRecurring(db, USER, '2026-09-22')
    expect(await Promise.all(created.map((t) => namesOf(t.tagIds)))).toEqual([['standup']])

    const renamed = await updateRecurring(db, USER, { id: rule.id, tags: ['other'] }, '2026-09-22')
    expect(await namesOf(renamed.tagIds)).toEqual(['other'])
  })
})
