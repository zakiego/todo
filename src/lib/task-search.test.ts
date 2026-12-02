import { describe, expect, it } from 'vitest'
import { searchTags, searchTasks } from './task-search'
import type { Project, Tag, Task } from '@/lib/types'

const task = (id: string, fields: Partial<Task>): Task =>
  ({ id, title: id, notes: '', tagIds: [], completed: false, projectId: null, ...fields }) as Task

const projects = [{ id: 'p1', name: 'Acme' } as Project]
const tagList = [
  { id: 'tag_call', name: 'call' },
  { id: 'tag_input', name: 'input' },
] as Tag[]
const tags = new Map(tagList.map((t) => [t.id, t] as const))

const tasks = [
  task('starts', { title: 'Call the bank' }),
  task('contains', { title: 'Ring the call centre' }),
  task('tagged', { title: 'Unrelated', tagIds: ['tag_call'] }),
  task('noted', { title: 'Unrelated too', notes: 'remember to call back' }),
  task('project', { title: 'Site visit', projectId: 'p1' }),
  task('done', { title: 'Call mum', completed: true }),
  task('miss', { title: 'Nothing to see' }),
  task('input', { title: 'Plan the #input week', tagIds: ['tag_input'] }),
]

const ids = (q: string) => searchTasks(tasks, projects, q, tags).map((t) => t.id)

describe('searchTasks', () => {
  it('matches title, tag, notes and project name', () => {
    expect(ids('call')).toContain('starts')
    expect(ids('call')).toContain('tagged')
    expect(ids('call')).toContain('noted')
    expect(ids('acme')).toEqual(['project'])
  })

  it('ranks a title match over a tag, note or project one', () => {
    expect(ids('call').slice(0, 2)).toEqual(['starts', 'contains'])
  })

  it('keeps closed tasks findable but out of the way', () => {
    const order = ids('call')
    expect(order).toContain('done')
    expect(order.indexOf('done')).toBeGreaterThan(order.indexOf('starts'))
  })

  it('leaves out what does not match, and returns nothing for an empty query', () => {
    expect(ids('call')).not.toContain('miss')
    expect(ids('   ')).toEqual([])
  })

  it('looks at tags only for a # query', () => {
    expect(ids('#cal')).toEqual(['tagged'])
    expect(ids('#inp')).toEqual(['input'])
    expect(ids('#')).toEqual([])
  })
})

describe('searchTags', () => {
  it('lists the tags a # query names, and none for a plain query', () => {
    expect(searchTags(tagList, '#inp').map((t) => t.id)).toEqual(['tag_input'])
    expect(searchTags(tagList, '#').map((t) => t.id)).toEqual(['tag_call', 'tag_input'])
    expect(searchTags(tagList, 'inp')).toEqual([])
  })
})
