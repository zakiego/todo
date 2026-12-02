import { useMemo } from 'react'
import { CalendarArrowDown, PartyPopper, Plus } from 'lucide-react'
import { useProjectTree, useTasks } from '@/hooks/queries'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { useScreenContext } from '@/hooks/useScreenContext'
import { useToday } from '@/hooks/useToday'
import { useViewPrefs } from '@/hooks/useViewPrefs'
import { AllDone } from '@/components/AllDone'
import { TaskList } from '@/components/TaskList'
import { EmptyState } from '@/components/EmptyState'
import { InstallHint } from '@/components/InstallHint'
import { ProjectFilterChip } from '@/components/ProjectFilterChip'
import { ScreenHeader } from '@/components/ScreenHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { TodayEvents } from '@/components/TodayEvents'
import { ViewMenu } from '@/components/ViewMenu'
import { useTaskEditor } from '@/components/TaskEditorProvider'
import { Button } from '@/components/ui/button'
import { useTaskActions } from '@/hooks/useTaskActions'
import type { Task, TaskStatus } from '@/lib/types'
import { formatDayFull, toISODate } from '@/lib/date'
import { withGrace } from '@/lib/recently-completed'
import { projectFilter } from '@/lib/project-filter'
import { isDefaultViewPrefs } from '@/lib/view-prefs'
import { dueByToday, onToday } from '@/lib/screen-filters'

// Judged on the status a tick replaced, so a row ticked off in the In progress
// section stays there for its check animation instead of jumping to the dated
// list below.
const inProgress = (t: Task, from?: TaskStatus) => (from ?? t.status) === 'in_progress'

export function Today() {
  const { open } = useTaskEditor()
  const today = useToday()
  const { tasks, isLoading } = useTasks()
  const { prefs, update, reset } = useViewPrefs('today')
  const { defaults } = useScreenContext()
  const mode = prefs.groupBy === 'default' ? 'bucket' : prefs.groupBy
  const tree = useProjectTree()
  // Today for one project only (the View menu's Project choice).
  const filter = useMemo(() => projectFilter(tree, prefs.projectId), [tree, prefs.projectId])
  const shown = useMemo(() => (filter ? tasks.filter(filter.matches) : tasks), [tasks, filter])
  const filteredProject = filter?.kind === 'project' ? tree.byId.get(filter.projectId) : undefined
  // Every row would carry the same pill; a project with sub-projects keeps them
  // to say which one.
  const showProject = !filteredProject || tree.childrenByParent.has(filteredProject.id)
  // Due today, in the filtered project if there is one (the screen context).
  const newTask = () => open({ defaults })
  // A filter left on a project that's since been deleted doesn't count as a
  // change, so Reset view doesn't offer to undo something you can't see.
  const isCustom = !isDefaultViewPrefs({ ...prefs, projectId: filter ? prefs.projectId : null })
  // A dated sub-task belongs in Today on its own; a breadcrumb names its parent.
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t] as const)), [tasks])
  const recent = useRecentlyCompleted()
  const { list: working, leaving: workingLeaving } = useMemo(
    () => withGrace(shown, inProgress, recent),
    [shown, recent],
  )
  const { list: due, leaving } = useMemo(
    () =>
      withGrace(
        shown,
        // Overdue, due today, or planned for this week as a whole (its own
        // This week section). The two predicates are complementary on
        // `inProgress`, so a task is in exactly one of the lists.
        (t, from) => onToday(t, today) && !inProgress(t, from),
        recent,
        // Completed tasks only linger on Today for the day they were finished:
        // an overdue task ticked off days ago shouldn't reappear here.
        (t) => prefs.showCompleted && t.completedAt != null && toISODate(new Date(t.completedAt)) === today,
      ),
    [shown, today, prefs.showCompleted, recent],
  )

  // Counted off the whole list, not `due`: what's left for today includes
  // whatever is in progress, and leaves out this week's tasks, which are listed
  // but not due yet. Same expression as useAppBadge. It ignores the project
  // filter too: "All done" means the whole day, not one project's share of it.
  const remaining = useMemo(
    () => tasks.filter((t) => !t.completed && dueByToday(t, today)).length,
    [tasks, today],
  )

  return (
    <div>
      {/* The last thing due today, ticked off. */}
      <AllDone remaining={remaining} />
      <ScreenHeader
        subtitle={formatDayFull(today)}
        title="Today"
        action={
          <div className="flex items-center gap-1.5">
            <Button className="hidden gap-2 md:inline-flex" onClick={newTask}>
              <Plus className="size-4" />
              New task
            </Button>
            <ViewMenu
              prefs={prefs}
              isCustom={isCustom}
              onUpdate={update}
              onReset={reset}
              completedToggle
              projects={tree}
            />
          </div>
        }
      />
      {filter && <ProjectFilterChip filter={filter} tree={tree} onClear={() => update({ projectId: null })} />}
      <InstallHint />
      {working.length > 0 && (
        <section className="mb-7">
          <SectionHeader label="In progress" count={working.length} />
          {/* Default order and every date shown: a task started for later says
              so on its row ("Next week") rather than looking due today. */}
          <TaskList
            tasks={working}
            mode="none"
            showDate
            showProject={showProject}
            parentLookup={byId}
            leaving={workingLeaving}
          />
        </section>
      )}
      {/* The day's calendar, between what you're on and what's due. Events
          belong to no project, so a project filter leaves them out. */}
      {!filter && <TodayEvents day={today} />}
      {due.length > 0 ? (
        <TaskList
          tasks={due}
          mode={mode}
          subMode={prefs.subGroupBy}
          viewId="today"
          sortBy={prefs.sortBy}
          sortDir={prefs.sortDir}
          showDate={mode !== 'bucket'}
          showProject={showProject}
          parentLookup={byId}
          leaving={leaving}
          groupAction={({ key, tasks: group }) =>
            key === 'overdue' ? <MoveOverdue tasks={group} today={today} /> : null
          }
        />
      ) : (
        !isLoading &&
        working.length === 0 &&
        (filter ? (
          <EmptyState
            icon={PartyPopper}
            title={`Nothing due for ${filteredProject?.name ?? 'the Inbox'}`}
            description={
              remaining > 0
                ? `${remaining} more due today in other projects.`
                : 'Nothing is due in any other project either.'
            }
            action={
              <Button variant="outline" onClick={() => update({ projectId: null })}>
                Show all projects
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={PartyPopper}
            title="All clear for today"
            description="Nothing due today. Enjoy the calm, or plan something ahead."
            action={
              <Button variant="outline" onClick={newTask}>
                Add a task
              </Button>
            }
          />
        ))
      )}
    </div>
  )
}

// Yesterday's leftovers, dealt with in one tap instead of one task at a time.
// It's a single request, and a single Undo that puts every old date back.
function MoveOverdue({ tasks, today }: { tasks: Task[]; today: string }) {
  const actions = useTaskActions()
  const overdue = tasks.filter((t) => !t.completed)
  if (!overdue.length) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-my-1 h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      onClick={() => actions.rescheduleMany(overdue, { date: today, week: null })}
    >
      <CalendarArrowDown className="size-3.5" />
      Move to today
    </Button>
  )
}
