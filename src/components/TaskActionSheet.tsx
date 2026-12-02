import {
  Ban,
  CalendarDays,
  CalendarRange,
  CircleCheck,
  Copy,
  CornerLeftUp,
  Fingerprint,
  Flag,
  ListChecks,
  Play,
  RefreshCwOff,
  RotateCcw,
  Square,
  SquarePen,
  Timer,
  Trash2,
} from 'lucide-react'
import { BottomSheet, SheetChips, SheetHeading, SheetRow, SheetSection } from '@/components/BottomSheet'
import { DatePicker, type DueValue } from '@/components/DatePicker'
import { LinkFavicon } from '@/components/LinkFavicon'
import { ProjectDot } from '@/components/pills'
import { useIsRepeating, useProjectTree, useSetParent } from '@/hooks/queries'
import { useFocusOnTask } from '@/hooks/useFocusActions'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { PRIORITY_META, PRIORITY_OPTIONS } from '@/lib/constants'
import {
  addDays,
  formatWeekRange,
  quickDates,
  relativeDayLabel,
  relativeWeekLabel,
  startOfWeek,
  todayISO,
} from '@/lib/date'
import { startSelection } from '@/lib/selection'
import type { Priority, Task } from '@/lib/types'

// The phone's version of the row's right-click menu: the same quick edits, laid
// out for a thumb. Date, priority and project are chip rows rather than
// submenus, which a phone has no room to open beside a menu.
export function TaskActionSheet({
  task,
  open,
  onOpenChange,
  onToggle,
  onOpen,
}: {
  task: Task
  open: boolean
  onOpenChange: (open: boolean) => void
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
}) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={task.title}>
      <Body task={task} close={() => onOpenChange(false)} onToggle={onToggle} onOpen={onOpen} />
    </BottomSheet>
  )
}

function Body({
  task,
  close,
  onToggle,
  onOpen,
}: {
  task: Task
  close: () => void
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
}) {
  const projectTree = useProjectTree()
  const actions = useTaskActions()
  const focusOn = useFocusOnTask()
  const setParent = useSetParent()
  const repeating = useIsRepeating(task)
  // The Simple interface keeps open, complete and delete.
  const simple = useSimpleInterface()
  // Both unclosed statuses: a task you started keeps every quick edit, and the
  // Start row becomes Stop.
  const isOpen = !task.completed
  const working = task.status === 'in_progress'
  const today = todayISO()
  const thisWeek = startOfWeek(today)
  const project = task.projectId ? projectTree.byId.get(task.projectId) : undefined
  // Days first, then whole weeks. A week's chip value is its Monday behind
  // "week:", so it can't collide with a day's.
  const weekChips = [
    { label: 'This week', monday: thisWeek },
    { label: 'Next week', monday: addDays(thisWeek, 7) },
  ]
  const dueValue = task.dueDate ?? (task.dueWeek ? `week:${task.dueWeek}` : 'none')

  // Every action closes the sheet: the change itself is instant, and an Undo
  // toast is waiting underneath if it was the wrong one.
  const run = (action: () => void) => {
    close()
    action()
  }

  return (
    <>
      <SheetHeading
        title={task.title}
        meta={
          <>
            {task.dueDate && (
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="size-3" />
                {relativeDayLabel(task.dueDate, today)}
              </span>
            )}
            {task.dueWeek && (
              <span className="inline-flex items-center gap-1">
                <CalendarRange className="size-3" />
                {relativeWeekLabel(task.dueWeek, today)}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              {project ? <ProjectDot color={project.color} /> : null}
              {project?.name ?? 'Inbox'}
            </span>
          </>
        }
      />

      <SheetSection>
        <SheetRow icon={<SquarePen />} label="Open" onSelect={() => run(() => onOpen(task))} />
        <SheetRow
          icon={task.completed ? <RotateCcw /> : <CircleCheck />}
          label={task.completed ? 'Reopen' : 'Complete'}
          onSelect={() => run(() => onToggle(task, !task.completed))}
        />
        {isOpen && !simple && (
          <SheetRow
            icon={working ? <Square /> : <Play />}
            label={working ? 'Stop' : 'Start'}
            onSelect={() => run(() => actions.setInProgress(task, !working))}
          />
        )}
        {isOpen && !simple && <SheetRow icon={<Timer />} label="Focus" onSelect={() => run(() => focusOn(task))} />}
      </SheetSection>

      {isOpen && !simple && (
        <>
          <SheetSection label="Date">
            <SheetChips
              value={dueValue}
              choices={[
                ...quickDates(today).map((d) => ({ value: d.iso, label: d.label, meta: d.weekday })),
                ...weekChips.map((w) => ({
                  value: `week:${w.monday}`,
                  label: w.label,
                  meta: formatWeekRange(w.monday),
                })),
                { value: 'none', label: 'No date' },
              ]}
              onSelect={(v) => run(() => actions.reschedule(task, parseDueChip(v)))}
            />
            <DatePicker
              value={{ date: task.dueDate, week: task.dueWeek }}
              onChange={(due) => run(() => actions.reschedule(task, due))}
            >
              <SheetRow icon={<CalendarDays />} label="Pick a date…" onSelect={() => {}} />
            </DatePicker>
          </SheetSection>

          <SheetSection label="Priority">
            <SheetChips
              value={task.priority}
              choices={PRIORITY_OPTIONS.map((p) => ({
                value: p,
                label: p === 'none' ? 'None' : PRIORITY_META[p].short,
                icon: (
                  <Flag
                    className={PRIORITY_META[p].token ? 'size-3.5 fill-current' : 'size-3.5'}
                    style={PRIORITY_META[p].token ? { color: PRIORITY_META[p].token } : undefined}
                  />
                ),
              }))}
              onSelect={(v) => run(() => actions.setPriority(task, v as Priority))}
            />
          </SheetSection>

          {/* A sub-task's project follows its parent, so it can only leave the
              parent, not move on its own. */}
          {task.parentId ? (
            <SheetSection>
              <SheetRow
                icon={<CornerLeftUp />}
                label="Detach from parent"
                onSelect={() => run(() => setParent.mutate({ id: task.id, parentId: null }))}
              />
            </SheetSection>
          ) : (
            <SheetSection label="Project">
              <SheetChips
                value={task.projectId ?? 'inbox'}
                choices={[
                  { value: 'inbox', label: 'Inbox' },
                  ...projectTree.rows.map(({ project: p }) => ({
                    value: p.id,
                    label: p.name,
                    icon: <ProjectDot color={p.color} />,
                  })),
                ]}
                onSelect={(v) =>
                  run(() => {
                    const next = projectTree.byId.get(v)
                    actions.move(task, next?.id ?? null, next?.name ?? 'Inbox')
                  })
                }
              />
            </SheetSection>
          )}
        </>
      )}

      {!simple && (
        <SheetSection>
          {task.links.map((l) => (
            <SheetRow
              key={l.id}
              icon={<LinkFavicon link={l} className="size-[18px]" />}
              label={l.title}
              onSelect={() => run(() => window.open(l.url, '_blank', 'noopener,noreferrer'))}
            />
          ))}
          <SheetRow
            icon={<ListChecks />}
            label="Select…"
            onSelect={() => run(() => startSelection(task.id))}
          />
          <SheetRow
            icon={<Copy />}
            label="Copy title"
            onSelect={() => run(() => void navigator.clipboard.writeText(task.title).catch(() => {}))}
          />
          <SheetRow
            icon={<Fingerprint />}
            label="Copy ID"
            onSelect={() => run(() => void navigator.clipboard.writeText(task.id).catch(() => {}))}
          />
        </SheetSection>
      )}

      <SheetSection>
        {repeating && (
          <SheetRow
            icon={<RefreshCwOff />}
            label="Stop repeating"
            onSelect={() => run(() => actions.stopRepeating(task))}
          />
        )}
        {isOpen && !simple && <SheetRow icon={<Ban />} label="Cancel task" onSelect={() => run(() => actions.cancel(task))} />}
        <SheetRow icon={<Trash2 />} destructive label="Delete task" onSelect={() => run(() => actions.remove(task))} />
      </SheetSection>
    </>
  )
}

// The date chips carry one string each: a day's ISO date, a week's Monday
// behind "week:", or "none".
function parseDueChip(v: string): DueValue {
  if (v === 'none') return { date: null, week: null }
  if (v.startsWith('week:')) return { date: null, week: v.slice(5) }
  return { date: v, week: null }
}
