import { useState } from 'react'
import { CalendarDays, Check, CircleCheck, FolderInput, Trash2 } from 'lucide-react'
import { DatePicker } from '@/components/DatePicker'
import { OptionPicker } from '@/components/OptionPicker'
import { ProjectDot } from '@/components/pills'
import { useProjectTree, useTasks } from '@/hooks/queries'
import { useTaskActions } from '@/hooks/useTaskActions'
import { projectIndent } from '@/lib/constants'
import { clearSelection } from '@/lib/selection'
import { cn } from '@/lib/utils'

// What you can do to a handful of tasks at once. It takes the tab bar's place
// while the list is in selection mode, so the actions sit where the thumb
// already is.
export function SelectionBar({ ids }: { ids: ReadonlySet<string> }) {
  const { tasks } = useTasks()
  const projectTree = useProjectTree()
  const actions = useTaskActions()
  const [scheduling, setScheduling] = useState(false)
  const selected = tasks.filter((t) => ids.has(t.id))
  const count = selected.length

  // Every action is one request with one Undo toast, and leaves selection mode.
  const run = (action: () => void) => {
    action()
    clearSelection()
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur transition-[left] duration-250 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none [:root[data-sidebar-instant]_&]:transition-none md:left-64 rail:left-16">
      <div className="mx-auto flex max-w-lg items-center justify-between px-4 pt-2">
        <span className="text-sm font-semibold">
          <span className="num">{count}</span> selected
        </span>
        <button
          type="button"
          onClick={clearSelection}
          className="relative -mr-2 flex h-9 items-center rounded-lg px-2 text-sm font-medium text-muted-foreground active:bg-accent"
        >
          Done
        </button>
      </div>
      <div className="mx-auto flex max-w-lg items-stretch justify-around px-2 pb-[calc(0.375rem+env(safe-area-inset-bottom))] pt-1">
        <BarAction
          icon={<CircleCheck className="size-5" />}
          label="Complete"
          disabled={!count}
          onClick={() => run(() => actions.completeMany(selected))}
        />
        <DatePicker
          open={scheduling}
          onOpenChange={setScheduling}
          value={{ date: null, week: null }}
          onChange={(due) => run(() => actions.rescheduleMany(selected, due))}
        />
        <BarAction
          icon={<CalendarDays className="size-5" />}
          label="Date"
          disabled={!count}
          onClick={() => setScheduling(true)}
        />
        <OptionPicker
          title="Move to"
          side="top"
          value=""
          options={[
            { value: 'inbox', label: 'Inbox' },
            ...projectTree.rows.map(({ project: p, depth }) => ({
              value: p.id,
              label: p.name,
              icon: <ProjectDot color={p.color} className="mx-1" />,
              indent: projectIndent(depth, 12),
            })),
          ]}
          onSelect={(v) => {
            const project = projectTree.byId.get(v)
            run(() => actions.moveMany(selected, project?.id ?? null, project?.name ?? 'Inbox'))
          }}
        >
          <BarAction icon={<FolderInput className="size-5" />} label="Move" disabled={!count} />
        </OptionPicker>
        <BarAction
          icon={<Trash2 className="size-5" />}
          label="Delete"
          destructive
          disabled={!count}
          onClick={() => run(() => actions.removeMany(selected))}
        />
      </div>
    </div>
  )
}

function BarAction({
  icon,
  label,
  onClick,
  disabled = false,
  destructive = false,
}: {
  icon: React.ReactNode
  label: string
  onClick?: () => void
  disabled?: boolean
  destructive?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex w-16 flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-medium active:bg-accent disabled:opacity-40',
        destructive ? 'text-destructive' : 'text-foreground',
      )}
    >
      {icon}
      {label}
    </button>
  )
}

/** The circle that replaces a row's checkbox while tasks are being picked. */
export function SelectionMark({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 transition-colors',
        selected ? 'border-transparent bg-brand text-brand-foreground' : 'border-muted-foreground/35',
      )}
    >
      {selected && <Check className="size-3 stroke-[3.5]" />}
    </span>
  )
}
