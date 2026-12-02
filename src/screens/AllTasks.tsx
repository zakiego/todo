import { useMemo } from 'react'
import { Layers, Plus } from 'lucide-react'
import { useTasks } from '@/hooks/queries'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { useViewPrefs } from '@/hooks/useViewPrefs'
import { TaskList } from '@/components/TaskList'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ViewMenu } from '@/components/ViewMenu'
import { useTaskEditor } from '@/components/TaskEditorProvider'
import { Button } from '@/components/ui/button'
import { withGrace } from '@/lib/recently-completed'
import { buildTaskTree } from '@/lib/task-tree'

export function AllTasks() {
  const { open } = useTaskEditor()
  const { tasks: allTasks, isLoading } = useTasks()
  const { prefs, update, reset, isCustom } = useViewPrefs('all')
  const mode = prefs.groupBy === 'default' ? 'bucket' : prefs.groupBy
  const recent = useRecentlyCompleted()
  // Open tasks as a tree: top-level rows, sub-tasks nested under them.
  const { tree, leaving } = useMemo(() => {
    const { list, leaving } = withGrace(allTasks, () => true, recent)
    return { tree: buildTaskTree(list), leaving }
  }, [allTasks, recent])

  return (
    <div>
      <ScreenHeader
        subtitle="Everything open"
        title="All tasks"
        action={
          <div className="flex items-center gap-1.5">
            <Button className="hidden gap-2 md:inline-flex" onClick={() => open()}>
              <Plus className="size-4" />
              New task
            </Button>
            <ViewMenu prefs={prefs} isCustom={isCustom} onUpdate={update} onReset={reset} />
          </div>
        }
      />
      {tree.topLevel.length > 0 ? (
        <TaskList
          tasks={tree.topLevel}
          mode={mode}
          subMode={prefs.subGroupBy}
          viewId="all"
          showProject
          showDate
          sortBy={prefs.sortBy}
          sortDir={prefs.sortDir}
          nested
          childrenByParent={tree.childrenByParent}
          leaving={leaving}
        />
      ) : (
        !isLoading && (
          <EmptyState
            icon={Layers}
            title="No open tasks"
            description="Everything's done, or you haven't added anything yet."
            action={<Button variant="outline" onClick={() => open()}>Add your first task</Button>}
          />
        )
      )}
    </div>
  )
}
