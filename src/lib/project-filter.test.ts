import { describe, expect, it } from 'vitest'
import { buildProjectTree } from './project-tree'
import { INBOX_FILTER, projectFilter } from './project-filter'

const tree = buildProjectTree([
  { id: 'work', parentId: null },
  { id: 'client', parentId: 'work' },
  { id: 'deep', parentId: 'client' },
  { id: 'home', parentId: null },
])
const task = (projectId: string | null) => ({ projectId })

describe('projectFilter', () => {
  it('is off with no id', () => {
    expect(projectFilter(tree, null)).toBeNull()
  })

  it('takes a project and every sub-project under it', () => {
    const f = projectFilter(tree, 'work')!
    expect(f.kind).toBe('project')
    expect(f.matches(task('work'))).toBe(true)
    expect(f.matches(task('deep'))).toBe(true)
    expect(f.matches(task('home'))).toBe(false)
    expect(f.matches(task(null))).toBe(false)
  })

  it("leaves a sub-project's parent out", () => {
    const f = projectFilter(tree, 'client')!
    expect(f.matches(task('client'))).toBe(true)
    expect(f.matches(task('work'))).toBe(false)
  })

  it('takes only tasks with no project for the Inbox', () => {
    const f = projectFilter(tree, INBOX_FILTER)!
    expect(f.kind).toBe('inbox')
    expect(f.matches(task(null))).toBe(true)
    expect(f.matches(task('home'))).toBe(false)
  })

  it('turns itself off when the project is gone', () => {
    expect(projectFilter(tree, 'deleted')).toBeNull()
  })
})
