import { useMemo, useState } from 'react'
import { CheckCheck } from 'lucide-react'
import { useTasks } from '@/hooks/queries'
import { TaskList } from '@/components/TaskList'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { Button } from '@/components/ui/button'
import type { Task } from '@/lib/types'
import { formatCount } from '@/lib/utils'

const PAGE = 100

// Closed tasks only pile up, so they come a page at a time. A virtualizer would
// fight the sticky headers, the rows' varying heights and their swipes.
function PagedList({ tasks, byId }: { tasks: Task[]; byId: Map<string, Task> }) {
  const [shown, setShown] = useState(PAGE)
  return (
    <>
      <TaskList tasks={tasks.slice(0, shown)} mode="none" showProject showDate parentLookup={byId} />
      {tasks.length > shown && (
        <Button
          variant="ghost"
          className="mx-auto mt-2 flex text-muted-foreground"
          onClick={() => setShown((n) => n + PAGE)}
        >
          Load more ({formatCount(tasks.length - shown)})
        </Button>
      )}
    </>
  )
}

export function Completed() {
  const { tasks: allTasks, isLoading } = useTasks()
  const byId = useMemo(() => new Map(allTasks.map((t) => [t.id, t] as const)), [allTasks])
  // Closed tasks, most recently closed first, but done and cancelled stay in
  // separate sections: an abandoned task isn't an achievement, and the header
  // count would otherwise overstate the work actually finished.
  const { done, cancelled } = useMemo(() => {
    const closed = allTasks
      .filter((t) => t.completed)
      .sort((a, b) => (b.completedAt ?? b.cancelledAt ?? 0) - (a.completedAt ?? a.cancelledAt ?? 0))
    return {
      done: closed.filter((t) => t.status !== 'cancelled'),
      cancelled: closed.filter((t) => t.status === 'cancelled'),
    }
  }, [allTasks])

  return (
    <div>
      <ScreenHeader
        subtitle={
          cancelled.length
            ? `${formatCount(done.length)} done · ${formatCount(cancelled.length)} cancelled`
            : `${formatCount(done.length)} done`
        }
        title="Completed"
      />
      {done.length > 0 || cancelled.length > 0 ? (
        <>
          {done.length > 0 && <PagedList tasks={done} byId={byId} />}
          {cancelled.length > 0 && (
            <>
              <SectionHeader className="mt-6" count={cancelled.length} label="Cancelled" />
              <PagedList tasks={cancelled} byId={byId} />
            </>
          )}
        </>
      ) : (
        !isLoading && (
          <EmptyState
            icon={CheckCheck}
            title="Nothing completed yet"
            description="Check off a task and it'll land here."
          />
        )
      )}
    </div>
  )
}
