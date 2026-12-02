import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { Archive, ChevronRight, FolderOpen, FolderPlus, Hash, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { buildTaskTree } from '@/lib/task-tree'
import { withGrace } from '@/lib/recently-completed'
import { ancestorsOf, subtreeIds } from '@/lib/project-tree'
import type { TaskGroupKey, TaskSubGroupKey } from '@/lib/view-prefs'
import type { Project } from '@/lib/types'
import { useOpenTaskCounts, useProjectTree, useTasks } from '@/hooks/queries'
import { useProjectArchive } from '@/hooks/useProjectArchive'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { useViewPrefs } from '@/hooks/useViewPrefs'
import { TaskList } from '@/components/TaskList'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { ViewMenu } from '@/components/ViewMenu'
import { ProjectDot } from '@/components/pills'
import { ProjectContextMenu } from '@/components/ProjectContextMenu'
import { useTaskEditor } from '@/components/TaskEditorProvider'
import { useProjectDialogs } from '@/components/ProjectDialogs'
import { useTagDialogs } from '@/components/TagDialogs'
import { ActionMenu } from '@/components/ActionMenu'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/utils'

// A project's page lists its own tasks plus every sub-project's, at any depth,
// the same set its sidebar badge counts. Rows from a sub-project carry its chip.
export function ProjectView({ projectId }: { projectId: string }) {
  const { open } = useTaskEditor()
  const dialogs = useProjectDialogs()
  const tagDialogs = useTagDialogs()
  const { archive } = useProjectArchive()
  const tree = useProjectTree()
  const project = tree.byId.get(projectId)
  const ancestors = useMemo(() => ancestorsOf(tree, projectId), [tree, projectId])
  const subProjects = tree.childrenByParent.get(projectId) ?? []
  const { tasks: allTasks, isLoading } = useTasks()
  const viewId = `project:${projectId}`
  const { prefs, update, reset, isCustom } = useViewPrefs(viewId)
  // Grouping by project only means something once there are sub-projects.
  const groupKeys: TaskGroupKey[] = subProjects.length
    ? ['default', 'date', 'project', 'priority', 'tag', 'none']
    : ['default', 'date', 'priority', 'tag', 'none']
  const subAxes: TaskSubGroupKey[] = subProjects.length
    ? ['date', 'project', 'priority', 'tag']
    : ['date', 'priority', 'tag']
  const mode = prefs.groupBy === 'default' || !groupKeys.includes(prefs.groupBy) ? 'bucket' : prefs.groupBy
  // The last sub-project can go away while a view still groups by project.
  const subMode = prefs.subGroupBy === 'none' || subAxes.includes(prefs.subGroupBy) ? prefs.subGroupBy : 'none'

  // A project's page covers its whole subtree, so it reads as the sum of its
  // parts and matches its sidebar badge.
  const projectTasks = useMemo(() => {
    const ids = subtreeIds(tree, projectId)
    return allTasks.filter((t) => t.projectId !== null && ids.has(t.projectId))
  }, [allTasks, tree, projectId])
  const recent = useRecentlyCompleted()
  // Active tasks nest their sub-tasks; completed ones list flat below. A task
  // ticked a moment ago stays up top until its grace period ends.
  const { activeTree, leaving } = useMemo(() => {
    const { list, leaving } = withGrace(projectTasks, () => true, recent)
    return { activeTree: buildTaskTree(list), leaving }
  }, [projectTasks, recent])
  const done = useMemo(() => projectTasks.filter((t) => t.completed && !recent.has(t.id)), [projectTasks, recent])
  const byId = useMemo(() => new Map(allTasks.map((t) => [t.id, t] as const)), [allTasks])

  if (!project) {
    return (
      <EmptyState
        icon={FolderOpen}
        title="No such project"
        description="It may have been deleted or archived."
        action={
          <Button variant="outline" render={<Link to="/browse" />}>
            All projects
          </Button>
        }
      />
    )
  }

  return (
    <div>
      <ScreenHeader
        subtitle={ancestors.length > 0 ? <Breadcrumb ancestors={ancestors} /> : undefined}
        title={project.name}
        action={
          <div className="flex items-center gap-1.5">
            <Button className="hidden gap-2 md:inline-flex" onClick={() => open({ defaults: { projectId } })}>
              <Plus className="size-4" /> New task
            </Button>
            <ViewMenu
              prefs={prefs}
              isCustom={isCustom}
              onUpdate={update}
              onReset={reset}
              groupKeys={groupKeys}
              subAxes={subAxes}
              completedToggle
            />
            <ActionMenu
              title="Project options"
              heading={project.name}
              groups={[
                [
                  {
                    label: 'Add sub-project',
                    icon: <FolderPlus />,
                    movesFocus: true,
                    onSelect: () => dialogs.create({ parentId: projectId }),
                  },
                  {
                    label: 'New tag…',
                    icon: <Hash />,
                    movesFocus: true,
                    onSelect: () => tagDialogs.create({ projectId }),
                  },
                ],
                [
                  { label: 'Edit project', icon: <Pencil />, movesFocus: true, onSelect: () => dialogs.edit(project) },
                  { label: 'Archive project', icon: <Archive />, onSelect: () => archive(project) },
                  {
                    label: 'Delete project',
                    icon: <Trash2 />,
                    destructive: true,
                    movesFocus: true,
                    onSelect: () => dialogs.remove(project),
                  },
                ],
              ]}
            >
              <Button variant="ghost" size="icon" aria-label="Project options">
                <MoreHorizontal className="size-5" />
              </Button>
            </ActionMenu>
          </div>
        }
      />

      {subProjects.length > 0 && <SubProjectLinks projects={subProjects} />}

      {activeTree.topLevel.length > 0 ? (
        <TaskList
          tasks={activeTree.topLevel}
          mode={mode}
          subMode={subMode}
          viewId={viewId}
          currentProjectId={projectId}
          showDate={mode !== 'bucket'}
          sortBy={prefs.sortBy}
          sortDir={prefs.sortDir}
          nested
          childrenByParent={activeTree.childrenByParent}
          leaving={leaving}
        />
      ) : (
        !isLoading && (
          <EmptyState
            icon={FolderOpen}
            title={done.length ? 'All caught up' : 'No tasks here yet'}
            description={done.length ? 'Nothing open in this project.' : 'Add the first task to this project.'}
            action={<Button variant="outline" onClick={() => open({ defaults: { projectId } })}>Add a task</Button>}
          />
        )
      )}

      {/* Closed tasks stay hidden until the View menu asks for them, so the list
          matches the sidebar's open count. */}
      {prefs.showCompleted && done.length > 0 && (
        <div className="mt-9">
          <SectionHeader label="Completed" count={done.length} />
          <TaskList tasks={done} mode="none" currentProjectId={projectId} parentLookup={byId} />
        </div>
      )}
    </div>
  )
}

// Where a sub-project sits: a link to each project above it, top level first.
// Deep down it's the top, an ellipsis and the direct parent, since seven names
// on a phone is seven names nobody can read.
function Breadcrumb({ ancestors }: { ancestors: Project[] }) {
  const shown: (Project | null)[] =
    ancestors.length > 2 ? [ancestors[0], null, ancestors[ancestors.length - 1]] : ancestors
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1">
        {shown.map((a, i) => (
          <li key={a?.id ?? 'more'} className={a ? 'flex min-w-0 items-center gap-1' : 'flex shrink-0 items-center gap-1'}>
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />}
            {a ? (
              <Link
                to="/projects/$projectId"
                params={{ projectId: a.id }}
                className="truncate transition-colors hover:text-foreground active:opacity-60"
              >
                {a.name}
              </Link>
            ) : (
              <span title={ancestors.slice(1, -1).map((p) => p.name).join(' › ')}>…</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

// The project's direct sub-projects, one tap away. Each count includes the
// sub-project's own sub-projects, like the sidebar's.
function SubProjectLinks({ projects }: { projects: Project[] }) {
  const openCounts = useOpenTaskCounts()
  return (
    <nav aria-label="Sub-projects" className="-mt-2 mb-7 flex flex-wrap gap-2">
      {projects.map((p) => {
        const open = openCounts.get(p.id) ?? 0
        return (
          <ProjectContextMenu key={p.id} project={p}>
            {/* The after: overlay grows the 36px chip to a 44px touch target. */}
            <Link
              to="/projects/$projectId"
              params={{ projectId: p.id }}
              preload="viewport"
              className="relative inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border bg-card px-3.5 text-[13px] font-medium after:absolute after:-inset-y-1 after:inset-x-0 hover:bg-accent/60 active:bg-accent data-open:bg-accent/60"
            >
              <ProjectDot color={p.color} />
              <span className="truncate">{p.name}</span>
              {open > 0 && (
                <span className="num text-xs text-muted-foreground">
                  {formatCount(open)}
                  <span className="sr-only"> open</span>
                </span>
              )}
            </Link>
          </ProjectContextMenu>
        )
      })}
    </nav>
  )
}
