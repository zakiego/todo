import { useMemo } from 'react'
import { CalendarClock } from 'lucide-react'
import { useTasks } from '@/hooks/queries'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { useToday } from '@/hooks/useToday'
import { useViewPrefs } from '@/hooks/useViewPrefs'
import { TaskList } from '@/components/TaskList'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ViewMenu } from '@/components/ViewMenu'
import { withGrace } from '@/lib/recently-completed'
import { dueFrom } from '@/lib/screen-filters'

export function Upcoming() {
  const today = useToday()
  const { tasks, isLoading } = useTasks()
  const { prefs, update, reset, isCustom } = useViewPrefs('upcoming')
  // Smart grouping here is by day, so the 'date' choice would be redundant.
  const mode = prefs.groupBy === 'default' ? 'date' : prefs.groupBy
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t] as const)), [tasks])
  const recent = useRecentlyCompleted()
  // Everything open with a date from today forward, grouped by day, plus the
  // tasks planned for this week or a later one.
  const { list: scheduled, leaving } = useMemo(
    () => withGrace(tasks, (t) => dueFrom(t, today), recent),
    [tasks, today, recent],
  )

  return (
    <div>
      <ScreenHeader
        subtitle="What's coming up"
        title="Upcoming"
        action={
          <ViewMenu
            prefs={prefs}
            isCustom={isCustom}
            onUpdate={update}
            onReset={reset}
            groupKeys={['default', 'project', 'priority', 'tag', 'none']}
            smartGroup="date"
          />
        }
      />
      {scheduled.length > 0 ? (
        <TaskList
          tasks={scheduled}
          mode={mode}
          subMode={prefs.subGroupBy}
          viewId="upcoming"
          sortBy={prefs.sortBy}
          sortDir={prefs.sortDir}
          showDate
          parentLookup={byId}
          leaving={leaving}
        />
      ) : (
        !isLoading && (
          <EmptyState
            icon={CalendarClock}
            title="Nothing scheduled"
            description="Tasks with a date or a week ahead will show up here, grouped by day and week."
          />
        )
      )}
    </div>
  )
}
