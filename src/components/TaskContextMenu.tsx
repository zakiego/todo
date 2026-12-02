import { useCallback, useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import {
  Ban,
  CalendarDays,
  CircleCheck,
  Copy,
  CornerLeftUp,
  Fingerprint,
  Flag,
  FolderInput,
  Inbox,
  Link2,
  Play,
  RefreshCwOff,
  RotateCcw,
  Square,
  SquarePen,
  Timer,
  Trash2,
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { useIsRepeating, useProjectTree, useSetParent } from '@/hooks/queries'
import { useFocusHandoff } from '@/hooks/useFocusHandoff'
import { useLongPress } from '@/hooks/useLongPress'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useFocusOnTask } from '@/hooks/useFocusActions'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { PRIORITY_META, PRIORITY_OPTIONS, projectIndent } from '@/lib/constants'
import { addDays, formatDayShort, formatWeekRange, startOfWeek, todayISO } from '@/lib/date'
import type { Priority, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { LinkFavicon } from './LinkFavicon'
import { ProjectDot } from './pills'
import { TaskActionSheet } from './TaskActionSheet'

// A task row's quick edits, the ones that would otherwise mean opening the
// editor. `children` is the row, which becomes the trigger.
//
// On a phone that's a press-and-hold opening a bottom sheet (48px rows, chips
// instead of submenus); on desktop the right-click menu below. A closed task
// only gets the actions that still make sense for it.
export function TaskContextMenu({
  task,
  onToggle,
  onOpen,
  onLift,
  children,
}: {
  task: Task
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
  /** Claim the press at the 450ms mark, the row's drag does. Phone only. */
  onLift?: () => void
  children: React.ReactElement
}) {
  const desktop = useIsDesktop()
  if (!desktop) {
    return (
      <TaskPressSheet task={task} onToggle={onToggle} onOpen={onOpen} onLift={onLift}>
        {children}
      </TaskPressSheet>
    )
  }
  return <TaskRightClickMenu task={task} onToggle={onToggle} onOpen={onOpen}>{children}</TaskRightClickMenu>
}

// Press and hold a row to bring its actions up as a sheet. The row stays lit
// while it's open, as it does under the desktop menu.
function TaskPressSheet({
  task,
  onToggle,
  onOpen,
  onLift,
  children,
}: {
  task: Task
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
  onLift?: () => void
  children: React.ReactElement
}) {
  // Null until it's first asked for, so a long list doesn't hold a closed sheet
  // per row.
  const [open, setOpen] = useState<boolean | null>(null)
  // With a drag waiting on the press, the sheet opens when the finger comes up
  // rather than at the 450ms mark.
  const press = useLongPress(useCallback(() => setOpen(true), []), { onLift })
  return (
    <>
      {renderElement('div', { ...press.props, 'data-open': open ? '' : undefined }, children)}
      {open !== null && (
        <TaskActionSheet task={task} open={open} onOpenChange={setOpen} onToggle={onToggle} onOpen={onOpen} />
      )}
    </>
  )
}

function TaskRightClickMenu({
  task,
  onToggle,
  onOpen,
  children,
}: {
  task: Task
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
  children: React.ReactElement
}) {
  const focus = useFocusHandoff()
  return (
    <ContextMenu {...focus.menuProps}>
      <ContextMenuTrigger render={children} />
      {/* The items mount only while the menu is open, so a long list doesn't
          run their hooks (projects included) once per row. */}
      <ContextMenuContent {...focus.contentProps} className="w-48">
        <TaskMenuItems
          task={task}
          onToggle={onToggle}
          onOpen={(t) => focus.handOff(() => onOpen(t))}
        />
      </ContextMenuContent>
    </ContextMenu>
  )
}

function TaskMenuItems({
  task,
  onToggle,
  onOpen,
}: {
  task: Task
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
}) {
  const projectTree = useProjectTree()
  const actions = useTaskActions()
  const focusOn = useFocusOnTask()
  const setParent = useSetParent()
  const repeating = useIsRepeating(task)
  const subProps = useSubmenuProps()
  // The Simple interface keeps open, complete and delete.
  const simple = useSimpleInterface()
  // Both unclosed statuses: a task you started keeps every quick edit, and the
  // Start item becomes Stop.
  const isOpen = !task.completed
  const working = task.status === 'in_progress'
  const today = todayISO()
  const thisWeek = startOfWeek(today)
  // The DatePicker's quick picks: two days, then two whole weeks. A week's
  // radio value is its Monday behind "week:", so it can't match a day's.
  const dates = [
    { label: 'Today', iso: today },
    { label: 'Tomorrow', iso: addDays(today, 1) },
  ]
  const weeks = [
    { label: 'This week', monday: thisWeek },
    { label: 'Next week', monday: addDays(thisWeek, 7) },
  ]
  const dueValue = task.dueDate ?? (task.dueWeek ? `week:${task.dueWeek}` : 'none')

  return (
    <>
      <ContextMenuItem onSelect={() => onOpen(task)}>
        <SquarePen />
        Open
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => onToggle(task, !task.completed)}>
        {task.completed ? <RotateCcw /> : <CircleCheck />}
        {task.completed ? 'Reopen' : 'Complete'}
      </ContextMenuItem>
      {isOpen && !simple && (
        <ContextMenuItem onSelect={() => actions.setInProgress(task, !working)}>
          {working ? <Square /> : <Play />}
          {working ? 'Stop' : 'Start'}
        </ContextMenuItem>
      )}
      {isOpen && !simple && (
        <ContextMenuItem onSelect={() => focusOn(task)}>
          <Timer />
          Focus
        </ContextMenuItem>
      )}

      {isOpen && !simple && (
        <>
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <CalendarDays />
              Date
            </ContextMenuSubTrigger>
            <ContextMenuSubContent {...subProps}>
              <ContextMenuRadioGroup
                value={dueValue}
                onValueChange={(v) => {
                  if (v === dueValue) return
                  if (v === 'none') actions.reschedule(task, { date: null, week: null })
                  else if (v.startsWith('week:')) actions.reschedule(task, { date: null, week: v.slice(5) })
                  else actions.reschedule(task, { date: v, week: null })
                }}
              >
                {dates.map((d) => (
                  <ContextMenuRadioItem key={d.label} value={d.iso}>
                    {d.label}
                    <ContextMenuShortcut className="num tracking-normal">{formatDayShort(d.iso)}</ContextMenuShortcut>
                  </ContextMenuRadioItem>
                ))}
                <ContextMenuSeparator />
                {weeks.map((w) => (
                  <ContextMenuRadioItem key={w.label} value={`week:${w.monday}`}>
                    {w.label}
                    <ContextMenuShortcut className="num tracking-normal">{formatWeekRange(w.monday)}</ContextMenuShortcut>
                  </ContextMenuRadioItem>
                ))}
                <ContextMenuSeparator />
                <ContextMenuRadioItem value="none">No date</ContextMenuRadioItem>
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Flag />
              Priority
            </ContextMenuSubTrigger>
            <ContextMenuSubContent {...subProps}>
              <ContextMenuRadioGroup
                value={task.priority}
                onValueChange={(v) => actions.setPriority(task, v as Priority)}
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <ContextMenuRadioItem key={p} value={p}>
                    <Flag
                      className={cn(p === 'none' ? 'text-muted-foreground' : 'fill-current')}
                      style={PRIORITY_META[p].token ? { color: PRIORITY_META[p].token! } : undefined}
                    />
                    {PRIORITY_META[p].label}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {/* A sub-task's project follows its parent, as in the editor, so it
              can only leave the parent, not move on its own. */}
          {task.parentId ? (
            <ContextMenuItem onSelect={() => setParent.mutate({ id: task.id, parentId: null })}>
              <CornerLeftUp />
              Detach from parent
            </ContextMenuItem>
          ) : (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <FolderInput />
                Move to
              </ContextMenuSubTrigger>
              <ContextMenuSubContent {...subProps}>
                <ContextMenuRadioGroup
                  value={task.projectId ?? 'inbox'}
                  onValueChange={(v) => {
                    const project = projectTree.rows.find((r) => r.project.id === v)?.project
                    actions.move(task, project?.id ?? null, project?.name ?? 'Inbox')
                  }}
                >
                  <ContextMenuRadioItem value="inbox">
                    <Inbox className="text-muted-foreground" />
                    Inbox
                  </ContextMenuRadioItem>
                  {projectTree.rows.map(({ project: p, depth }) => (
                    <ContextMenuRadioItem
                      key={p.id}
                      value={p.id}
                      style={{ paddingLeft: 32 + projectIndent(depth, 12) }}
                    >
                      <ProjectDot color={p.color} className="mx-1" />
                      <span className="truncate">{p.name}</span>
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          )}
        </>
      )}

      {!simple && (
        <>
          <ContextMenuSeparator />
          {task.links.length === 1 && (
            <ContextMenuItem render={<a href={task.links[0].url} target="_blank" rel="noopener noreferrer" />}>
              <LinkFavicon link={task.links[0]} />
              Open link
            </ContextMenuItem>
          )}
          {task.links.length > 1 && (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <Link2 />
                Links
              </ContextMenuSubTrigger>
              <ContextMenuSubContent {...subProps}>
                {task.links.map((l) => (
                  <ContextMenuItem
                    key={l.id}
                    render={<a href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} />}
                  >
                    <LinkFavicon link={l} />
                    <span className="truncate">{l.title}</span>
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          )}
          <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(task.title).catch(() => {})}>
            <Copy />
            Copy title
          </ContextMenuItem>
          {/* The id is what the MCP tools take, so it can be handed to an agent. */}
          <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(task.id).catch(() => {})}>
            <Fingerprint />
            Copy ID
          </ContextMenuItem>
        </>
      )}

      <ContextMenuSeparator />
      {repeating && (
        <ContextMenuItem onSelect={() => actions.stopRepeating(task)}>
          <RefreshCwOff />
          Stop repeating
        </ContextMenuItem>
      )}
      {isOpen && !simple && (
        <ContextMenuItem onSelect={() => actions.cancel(task)}>
          <Ban />
          Cancel task
        </ContextMenuItem>
      )}
      <ContextMenuItem variant="destructive" onSelect={() => actions.remove(task)}>
        <Trash2 />
        Delete task
      </ContextMenuItem>
    </>
  )
}

// A long project list scrolls rather than running off the screen.
function useSubmenuProps(): Partial<React.ComponentProps<typeof ContextMenuSubContent>> {
  return {
    className: 'max-h-(--available-height) max-w-56 overflow-y-auto',
  }
}
