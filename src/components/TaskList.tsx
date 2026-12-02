import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import { useFoldingDeletes, useProjectTree, useTagMap } from '@/hooks/queries'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useToday } from '@/hooks/useToday'
import { useCollapsedGroups } from '@/hooks/useCollapsedGroups'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { MAX_TASK_INDENT } from '@/lib/constants'
import { cn } from '@/lib/utils'
import { PressMenu } from './ActionMenu'
import { useTaskEditor } from './TaskEditorProvider'
import { SectionHeader, type SectionHeaderVariant } from './SectionHeader'
import { TaskRow } from './TaskRow'
import { bucketFor } from '@/lib/date'
import {
  type GroupMode,
  type SubGroupMode,
  type TaskGroup,
  groupStorageMode,
  groupTasks,
  isSubGrouped,
  subGroupKey,
} from '@/lib/task-group'
import { makeTaskComparator, type TaskSortDir, type TaskSortKey } from '@/lib/task-sort'
import type { Task } from '@/lib/types'

export type { GroupMode, SubGroupMode }

// Section headers stay put under the phone's top bar (and under nothing on
// desktop, where --topbar-h is 0), so the day a row belongs to is always on
// screen. Only the outer level pins: a second sticky layer would have to know
// the first one's height, and the group a row sits in matters more than the
// slice of it.
const stickyHeaderCls = 'sticky top-(--topbar-h) z-10 bg-background pt-1'

// A long list opening next to a screen slide: only this many rows go in with the
// new screen, so the slide starts on time, and the rest follow behind it. The
// spacer keeps the page as long as it's going to be, so going back to a scrolled
// list lands where it was left.
const LONG_LIST = 100
const FIRST_ROWS = 30
const ROW_ESTIMATE = 56

export function TaskList({
  tasks,
  mode = 'bucket',
  subMode = 'none',
  showProject = true,
  showDate = false,
  sortBy = 'default',
  sortDir = 'asc',
  viewId,
  currentProjectId,
  nested = false,
  childrenByParent,
  parentLookup,
  leaving,
  groupAction,
}: {
  tasks: Task[]
  mode?: GroupMode
  /** Split each group again on a second axis ("Project, then due date"). */
  subMode?: SubGroupMode
  showProject?: boolean
  showDate?: boolean
  sortBy?: TaskSortKey
  sortDir?: TaskSortDir
  /** Set to make group sections collapsible, remembered per view in this browser. */
  viewId?: string
  /** On a project's page: its own rows skip the project chip, sub-projects' keep it. */
  currentProjectId?: string
  /** Nest each task's sub-tasks under it (container views). Requires childrenByParent. */
  nested?: boolean
  /** parentId → child tasks, for nested rendering. */
  childrenByParent?: Map<string, Task[]>
  /** id → task, so a child row can show a breadcrumb to its parent (flat views). */
  parentLookup?: Map<string, Task>
  /** Just-ticked rows at the end of their grace period, collapsing out (withGrace). */
  leaving?: ReadonlySet<string>
  /** An action for a group's header, e.g. "Move to today" on Overdue. */
  groupAction?: (group: { key: string; tasks: Task[] }) => React.ReactNode
}) {
  const tree = useProjectTree()
  const tagMap = useTagMap()
  const actions = useTaskActions()
  const folding = useFoldingDeletes()
  const { open } = useTaskEditor()
  const today = useToday()
  // Sub-tasks render expanded by default in nested views; this tracks the ones
  // the user has collapsed (empty = all expanded).
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set())
  const toggleParent = useCallback(
    (id: string) =>
      setCollapsedParents((prev) => {
        const next = new Set(prev)
        next.has(id) ? next.delete(id) : next.add(id)
        return next
      }),
    [],
  )
  const openTask = useCallback((task: Task) => open({ task }), [open])
  const [allRows, setAllRows] = useState(tasks.length <= LONG_LIST)
  useEffect(() => {
    if (!allRows) startTransition(() => setAllRows(true))
  }, [allRows])
  // Tasks arrive in canonical agenda order; re-sort only for a custom choice.
  const sorted = useMemo(
    () => (sortBy === 'default' ? tasks : [...tasks].sort(makeTaskComparator(sortBy, sortDir))),
    [tasks, sortBy, sortDir],
  )
  const groups = useMemo(
    () => groupTasks(sorted, mode, subMode, { today, tree, tags: tagMap, currentProjectId }),
    [sorted, mode, subMode, today, tree, tagMap, currentProjectId],
  )
  const subGrouped = isSubGrouped(mode, subMode)
  const { collapsed, toggle: toggleGroup, setAll } = useCollapsedGroups(
    viewId ?? '',
    groupStorageMode(mode, subMode),
  )
  const collapsible = viewId != null
  // Collapse all / Expand all works the outer level; the inner sections come
  // back the way the user left them.
  const headerKeys = groups.filter((g) => g.label).map((g) => g.key)
  // When any header on a level has a dot, the ones without (Inbox, No tag) keep
  // its room, so every label on that level starts in the same place.
  const dotRoom: Record<SectionHeaderVariant, boolean> = {
    section: groups.some((g) => g.tone),
    sub: groups.some((g) => g.subgroups?.some((s) => s.tone)),
  }
  // A grouping level already names the axis it split on, no chip or date per row.
  const showChip = showProject && mode !== 'project' && !(subGrouped && subMode === 'project')
  const showRowDate = showDate && mode !== 'date' && !(subGrouped && subMode === 'date')

  // A row in Overdue or Later needs its date whatever the view: three years late
  // and yesterday are both just "Overdue" otherwise.
  const bucketNeedsDate = (t: Task) => {
    if (mode !== 'bucket' || (subGrouped && subMode === 'date')) return false
    const bucket = bucketFor(t, today)
    return bucket === 'overdue' || bucket === 'later'
  }

  // One task row, wired to the toggle/open handlers. `childrenOpen` asks for the
  // expand chevron (nested mode); `parent` shows a breadcrumb (flat mode, and a
  // nested row past the indent cap); `groupTag` is the tag its section already
  // names, left off the row like the project chip is.
  const renderRow = (t: Task, opts?: { childrenOpen?: boolean; parent?: Task; groupTag?: string }) => (
    <TaskRow
      key={t.id}
      task={t}
      project={showChip && t.projectId && t.projectId !== currentProjectId ? tree.byId.get(t.projectId) : undefined}
      // An id with no tag behind it (deleted a moment ago) just doesn't show.
      tags={t.tagIds.flatMap((id) => (id === opts?.groupTag ? [] : (tagMap.get(id) ?? [])))}
      parent={opts?.parent}
      childrenOpen={opts?.childrenOpen}
      onToggleChildren={opts?.childrenOpen === undefined ? undefined : toggleParent}
      showDate={showRowDate || bucketNeedsDate(t)}
      leaving={(leaving?.has(t.id) ?? false) || folding.has(t.id)}
      onToggle={actions.toggle}
      onOpen={openTask}
    />
  )

  // A task plus its nested sub-tasks, and theirs, to any depth. The expand
  // chevron sits at the row's right edge, in line with the section header's, so
  // a top-level checkbox never moves: it lines up the same in every list, with
  // or without sub-tasks. Sub-tasks indent to the parent's title for
  // MAX_TASK_INDENT levels. Deeper ones line up with the last of those and show
  // a breadcrumb to their parent instead.
  //
  // A node is one element: its guide line and elbow, its row, then its
  // sub-tasks. The row stays a direct child of the node, which is what the
  // in-progress divider rule in app.css looks for.
  const renderNode = (t: Task, depth = 0, last = false, parent?: Task, groupTag?: string): React.ReactNode => {
    const kids = childrenByParent?.get(t.id) ?? []
    const isOpen = !collapsedParents.has(t.id)
    const indented = depth > 0 && depth <= MAX_TASK_INDENT
    return (
      <div key={t.id} className={cn(indented && 'relative pl-5')}>
        {/* The guide line drops from the parent's checkbox and bends into each
            sub-task. It runs on past a sub-task (and everything under it) that
            still has siblings below, and ends on the last one's elbow. */}
        {indented && !last && <span className="absolute -inset-y-px left-0 w-px bg-border/60" aria-hidden />}
        {/* The elbow ends level with the sub-task's checkbox: the row's top
            padding (plus the 6px over an in-progress row's frame, see TaskRow's
            FoldAway) and half a title line (the same centring rule), plus the
            1px it starts above the row. */}
        {indented && (
          <span
            className={cn(
              'absolute -top-px left-0 w-4 rounded-bl-md border-b border-l border-border/60 text-[15px] leading-snug',
              t.status === 'in_progress' ? 'h-[calc(1rem_+_0.5lh_+_1px)]' : 'h-[calc(0.625rem_+_0.5lh_+_1px)]',
            )}
            aria-hidden
          />
        )}
        {renderRow(t, {
          childrenOpen: kids.length ? isOpen : undefined,
          parent: depth > MAX_TASK_INDENT ? parent : undefined,
          groupTag,
        })}
        {kids.length > 0 && isOpen && (
          <div
            className={cn(
              'mb-1 flex flex-col divide-y divide-dashed divide-border/70',
              // Past the indent cap the sub-tasks sit flush under their parent,
              // so a divider parts them from it the way it parts siblings.
              depth < MAX_TASK_INDENT ? 'ml-3.5' : 'border-t border-dashed border-border/70',
            )}
          >
            {kids.map((c, i) => renderNode(c, depth + 1, i === kids.length - 1, t))}
          </div>
        )}
      </div>
    )
  }

  // Only the rows a tag section gathered drop its chip. A sub-task nested under
  // one wasn't sorted by its tags, so it keeps them all.
  let budget = allRows ? Infinity : FIRST_ROWS
  const renderRows = (all: Task[], groupTag?: string) => {
    const list = all.slice(0, budget)
    budget -= list.length
    return (
      <>
        <div className="flex flex-col divide-y divide-dashed divide-border">
          {nested
            ? list.map((t) => renderNode(t, 0, false, undefined, groupTag))
            : list.map((t) => renderRow(t, { parent: t.parentId ? parentLookup?.get(t.parentId) : undefined, groupTag }))}
        </div>
        {list.length < all.length && <div aria-hidden style={{ height: (all.length - list.length) * ROW_ESTIMATE }} />}
      </>
    )
  }

  // One section at either level: an optional header over its body. The outer
  // level pins and carries the fold-everything context menu; the inner one is
  // the quieter header, still collapsible on its own.
  const renderSection = (
    key: string,
    g: TaskGroup,
    body: React.ReactNode,
    variant: SectionHeaderVariant,
    action?: React.ReactNode,
  ) => {
    const headerCls = cn(variant === 'section' && stickyHeaderCls, 'flex items-center gap-2')

    if (!collapsible || !g.label) {
      return (
        <section key={key}>
          {g.label && (
            <div className={headerCls}>
              <SectionHeader
                className="min-w-0 flex-1"
                variant={variant}
                label={g.label}
                tone={g.tone}
                alert={g.alert}
                reserveDot={dotRoom[variant]}
                count={g.tasks.length}
                meta={g.meta}
              />
              {action}
            </div>
          )}
          {body}
        </section>
      )
    }

    const isCollapsed = collapsed.has(key)
    const header = (
      <div className={headerCls}>
        <CollapsibleTrigger
          render={
            <SectionHeader
              className="min-w-0 flex-1"
              variant={variant}
              label={g.label}
              tone={g.tone}
              alert={g.alert}
              reserveDot={dotRoom[variant]}
              count={g.tasks.length}
              meta={g.meta}
              collapsed={isCollapsed}
            />
          }
        />
        {action}
      </div>
    )
    return (
      <Collapsible key={key} render={<section />} open={!isCollapsed} onOpenChange={() => toggleGroup(key)}>
        {variant === 'section' ? (
          /* Right-click (or long-press) a header to fold every group at
             once. The menu's trigger is a wrapper, so its data-open
             doesn't overwrite the collapsible's on the button. */
          <PressMenu
            title="Sections"
            groups={[
              [
                {
                  label: 'Collapse all',
                  icon: <ChevronsDownUp />,
                  disabled: headerKeys.every((k) => collapsed.has(k)),
                  onSelect: () => setAll(headerKeys, true),
                },
                {
                  label: 'Expand all',
                  icon: <ChevronsUpDown />,
                  disabled: headerKeys.every((k) => !collapsed.has(k)),
                  onSelect: () => setAll(headerKeys, false),
                },
              ],
            ]}
          >
            {header}
          </PressMenu>
        ) : (
          header
        )}
        {/* A fade and the chevron's turn: animating a section's height lays
            out the whole list each frame. */}
        <CollapsibleContent className="data-open:animate-fade">{body}</CollapsibleContent>
      </Collapsible>
    )
  }

  return (
    <div className="flex flex-col gap-7">
      {groups.map((g) => {
        const body = g.subgroups ? (
          <div className="flex flex-col gap-4 pt-0.5">
            {g.subgroups.map((s) =>
              renderSection(subGroupKey(g.key, s.key), s, renderRows(s.tasks, s.tagId ?? g.tagId), 'sub'),
            )}
          </div>
        ) : (
          renderRows(g.tasks, g.tagId)
        )
        return renderSection(g.key, g, body, 'section', groupAction?.({ key: g.key, tasks: g.tasks }))
      })}
    </div>
  )
}
