import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { Hash, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { useProjectTree, useTagCounts, useTagMap, useTasks } from '@/hooks/queries'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { useScreenContext } from '@/hooks/useScreenContext'
import { useViewPrefs } from '@/hooks/useViewPrefs'
import { TaskList } from '@/components/TaskList'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ViewMenu } from '@/components/ViewMenu'
import { useTagDialogs } from '@/components/TagDialogs'
import { useTaskEditor } from '@/components/TaskEditorProvider'
import { ActionMenu } from '@/components/ActionMenu'
import { Button } from '@/components/ui/button'
import { projectColor } from '@/lib/constants'
import { withGrace } from '@/lib/recently-completed'
import { buildTaskTree } from '@/lib/task-tree'
import { formatCount } from '@/lib/utils'

// One tag's open tasks, from every project, built like All tasks. New task
// starts with the tag on, and in its project for a project's tag (the screen
// context says so, for the + button too).
export function TagView({ tagId }: { tagId: string }) {
  const { open } = useTaskEditor()
  const dialogs = useTagDialogs()
  const tag = useTagMap().get(tagId)
  const tree = useProjectTree()
  const scope = tag?.projectId ? tree.byId.get(tag.projectId) : undefined
  const openCount = useTagCounts().get(tagId) ?? 0
  const { tasks: allTasks, isLoading } = useTasks()
  const viewId = `tag:${tagId}`
  const { prefs, update, reset, isCustom } = useViewPrefs(viewId)
  const mode = prefs.groupBy === 'default' ? 'bucket' : prefs.groupBy
  const recent = useRecentlyCompleted()
  // Open tasks as a tree: a tagged task's tagged sub-tasks nest under it.
  const { taskTree, leaving } = useMemo(() => {
    const { list, leaving } = withGrace(allTasks, (t) => t.tagIds.includes(tagId), recent)
    return { taskTree: buildTaskTree(list), leaving }
  }, [allTasks, tagId, recent])
  const { defaults } = useScreenContext()
  const addTask = () => open({ defaults })

  if (!tag) {
    return (
      <EmptyState
        icon={Hash}
        title="No such tag"
        description="It may have been deleted."
        action={
          <Button variant="outline" render={<Link to="/tags" />}>
            All tags
          </Button>
        }
      />
    )
  }

  return (
    <div>
      <ScreenHeader
        dot={projectColor(tag.color).dot}
        subtitle={
          <>
            {scope ? (
              <Link
                to="/projects/$projectId"
                params={{ projectId: scope.id }}
                className="truncate transition-colors hover:text-foreground"
              >
                {scope.name}
              </Link>
            ) : (
              <span>{tag.projectId ? 'Archived project' : 'Universal'}</span>
            )}
            <span aria-hidden>·</span>
            <span className="shrink-0">{formatCount(openCount)} open</span>
          </>
        }
        title={`#${tag.name}`}
        action={
          <div className="flex items-center gap-1.5">
            <Button className="hidden gap-2 md:inline-flex" onClick={addTask}>
              <Plus className="size-4" /> New task
            </Button>
            {/* Every task here carries the tag, so it isn't offered as a grouping. */}
            <ViewMenu
              prefs={prefs}
              isCustom={isCustom}
              onUpdate={update}
              onReset={reset}
              groupKeys={['default', 'date', 'project', 'priority', 'none']}
              subAxes={['date', 'project', 'priority']}
            />
            <ActionMenu
              title="Tag options"
              heading={`#${tag.name}`}
              groups={[
                [{ label: 'Edit tag', icon: <Pencil />, movesFocus: true, onSelect: () => dialogs.edit(tag) }],
                [
                  {
                    label: 'Delete tag',
                    icon: <Trash2 />,
                    destructive: true,
                    movesFocus: true,
                    onSelect: () => dialogs.remove(tag),
                  },
                ],
              ]}
            >
              <Button variant="ghost" size="icon" aria-label="Tag options">
                <MoreHorizontal className="size-5" />
              </Button>
            </ActionMenu>
          </div>
        }
      />
      {taskTree.topLevel.length > 0 ? (
        <TaskList
          tasks={taskTree.topLevel}
          mode={mode}
          subMode={prefs.subGroupBy}
          viewId={viewId}
          showProject
          showDate
          sortBy={prefs.sortBy}
          sortDir={prefs.sortDir}
          nested
          childrenByParent={taskTree.childrenByParent}
          leaving={leaving}
        />
      ) : (
        !isLoading && (
          <EmptyState
            icon={Hash}
            title="Nothing open here"
            description={`No open task carries #${tag.name}.`}
            action={
              <Button variant="outline" onClick={addTask}>
                Add a task
              </Button>
            }
          />
        )
      )}
    </div>
  )
}
