import { useLocation, useMatch } from '@tanstack/react-router'
import { useProjectTree, useTagMap } from '@/hooks/queries'
import { useViewPrefs } from '@/hooks/useViewPrefs'
import { useToday } from '@/hooks/useToday'
import { projectFilter } from '@/lib/project-filter'
import { subtreeIds } from '@/lib/project-tree'
import { startOfWeek } from '@/lib/date'
import { dueFrom, onToday } from '@/lib/screen-filters'
import type { Task } from '@/lib/types'

export interface NewTaskDefaults {
  dueDate?: string | null
  dueWeek?: string | null
  projectId?: string | null
  tagIds?: string[]
}

export interface ScreenContext {
  /** What + fills in: Today → due today, a calendar day → that day, a project → that project. */
  defaults: NewTaskDefaults
  /** Whether a task with these fields shows up on this screen. */
  shows: (t: Pick<Task, 'dueDate' | 'dueWeek' | 'projectId' | 'tagIds'>) => boolean
}

// What the screen on show means for a new task. Anywhere without a date or a
// project of its own, a new task goes to the Inbox.
export function useScreenContext(): ScreenContext {
  const pathname = useLocation({ select: (l) => l.pathname.replace(/\/+$/, '') || '/' })
  const routeProjectId = useMatch({
    from: '/_app/projects/$projectId',
    shouldThrow: false,
    select: (m) => m.params.projectId,
  })
  const calendarDay = useMatch({ from: '/_app/calendar', shouldThrow: false, select: (m) => m.search.day })
  const routeTagId = useMatch({ from: '/_app/tags_/$tagId', shouldThrow: false, select: (m) => m.params.tagId })
  const tree = useProjectTree()
  const todayProject = useViewPrefs('today').prefs.projectId
  const tag = useTagMap().get(routeTagId ?? '')
  const today = useToday()

  // Only while the project exists: a deleted one would fail server-side. Its
  // page covers the whole subtree, so a task in a sub-project shows there too.
  if (routeProjectId && tree.byId.has(routeProjectId)) {
    const ids = subtreeIds(tree, routeProjectId)
    return {
      defaults: { projectId: routeProjectId },
      shows: (t) => t.projectId !== null && ids.has(t.projectId),
    }
  }
  // A tag's page: the task starts with the tag on, and a project's tag puts it
  // in that project, where the tag is offered.
  if (tag) {
    const projectId = tag.projectId && tree.byId.has(tag.projectId) ? tag.projectId : null
    return {
      defaults: { tagIds: [tag.id], ...(projectId ? { projectId } : {}) },
      shows: (t) => t.tagIds.includes(tag.id),
    }
  }
  switch (pathname) {
    case '/': {
      // Today narrowed to one project: a new task goes there (the Inbox is
      // where it goes anyway), and shows here only if it lands in it.
      const filter = projectFilter(tree, todayProject)
      return {
        defaults: { dueDate: today, ...(filter?.kind === 'project' ? { projectId: filter.projectId } : {}) },
        shows: (t) => onToday(t, today) && (!filter || filter.matches(t)),
      }
    }
    case '/calendar': {
      const day = calendarDay ?? today
      // The day's list, plus the section for tasks planned for its whole week.
      return {
        defaults: { dueDate: day },
        shows: (t) => t.dueDate === day || t.dueWeek === startOfWeek(day),
      }
    }
    case '/upcoming':
      return { defaults: {}, shows: (t) => dueFrom(t, today) }
    case '/inbox':
      return { defaults: {}, shows: (t) => t.projectId === null }
    case '/all':
      return { defaults: {}, shows: () => true }
    default:
      return { defaults: {}, shows: () => false }
  }
}
