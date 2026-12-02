import { useMemo } from 'react'
import { Inbox as InboxIcon, Plus } from 'lucide-react'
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

// Open tasks that aren't in a project: where a quick capture lands until it's
// filed. Laid out like a project page, sub-tasks nested under their parent.
export function Inbox() {
  const { open } = useTaskEditor()
  const { tasks: allTasks, isLoading } = useTasks()
  const { prefs, update, reset, isCustom } = useViewPrefs('inbox')
  const mode = prefs.groupBy === 'default' ? 'bucket' : prefs.groupBy
  const recent = useRecentlyCompleted()
  const { tree, leaving } = useMemo(() => {
    const { list, leaving } = withGrace(allTasks, (t) => t.projectId === null, recent)
    return { tree: buildTaskTree(list), leaving }
  }, [allTasks, recent])

  return (
    <div>
      <ScreenHeader
        subtitle="Not in a project yet"
        title="Inbox"
        action={
          <div className="flex items-center gap-1.5">
            <Button className="hidden gap-2 md:inline-flex" onClick={() => open()}>
              <Plus className="size-4" />
              New task
            </Button>
            <ViewMenu
              prefs={prefs}
              isCustom={isCustom}
              onUpdate={update}
              onReset={reset}
              groupKeys={['default', 'date', 'priority', 'tag', 'none']}
              subAxes={['date', 'priority', 'tag']}
            />
          </div>
        }
      />
      {tree.topLevel.length > 0 ? (
        <TaskList
          tasks={tree.topLevel}
          mode={mode}
          subMode={prefs.subGroupBy}
          viewId="inbox"
          showProject={false}
          showDate={mode !== 'bucket'}
          sortBy={prefs.sortBy}
          sortDir={prefs.sortDir}
          nested
          childrenByParent={tree.childrenByParent}
          leaving={leaving}
        />
      ) : (
        !isLoading && (
          <EmptyState
            icon={InboxIcon}
            title="Inbox zero"
            description="Tasks you add without a project land here until you file them."
            action={
              <Button variant="outline" onClick={() => open()}>
                Add a task
              </Button>
            }
          />
        )
      )}
    </div>
  )
}
