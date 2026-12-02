import { useMemo, useState } from 'react'
import { CalendarRange, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useProjects, useTasks } from '@/hooks/queries'
import { useRecentlyCompleted } from '@/hooks/useRecentlyCompleted'
import { useToday } from '@/hooks/useToday'
import { ScreenHeader } from '@/components/ScreenHeader'
import { TaskList } from '@/components/TaskList'
import { useTaskEditor } from '@/components/TaskEditorProvider'
import { PressMenu } from '@/components/ActionMenu'
import { Button } from '@/components/ui/button'
import {
  diffDays,
  formatDayShort,
  formatWeekRange,
  fromISODate,
  monthGrid,
  monthName,
  relativeDayLabel,
  relativeWeekLabel,
  startOfWeek,
  WEEKDAY_HEADERS,
} from '@/lib/date'
import { projectColor } from '@/lib/constants'
import { withGrace } from '@/lib/recently-completed'
import type { Task } from '@/lib/types'
import { cn } from '@/lib/utils'

export function CalendarView({ selected, onSelect }: { selected: string; onSelect: (iso: string) => void }) {
  const { open } = useTaskEditor()
  const today = useToday()
  // The month on screen starts at the selected day's; the arrows move it freely.
  const init = fromISODate(selected)
  const [view, setView] = useState({ y: init.getFullYear(), m: init.getMonth() })
  const { tasks } = useTasks()
  const projects = useProjects()
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t] as const)), [tasks])

  const byDate = useMemo(() => {
    const m = new Map<string, Task[]>()
    for (const t of tasks)
      if (!t.completed && t.dueDate) (m.get(t.dueDate) ?? m.set(t.dueDate, []).get(t.dueDate)!).push(t)
    return m
  }, [tasks])
  // Open tasks planned for a whole week, by the week's Monday.
  const byWeek = useMemo(() => {
    const m = new Map<string, Task[]>()
    for (const t of tasks)
      if (!t.completed && t.dueWeek) (m.get(t.dueWeek) ?? m.set(t.dueWeek, []).get(t.dueWeek)!).push(t)
    return m
  }, [tasks])

  const cells = monthGrid(view.y, view.m, today)
  const recent = useRecentlyCompleted()
  const selectedWeek = startOfWeek(selected)
  const { list: selectedTasks, leaving } = useMemo(
    () => withGrace(tasks, (t) => t.dueDate === selected, recent),
    [tasks, selected, recent],
  )
  const weekTasks = byWeek.get(selectedWeek) ?? []

  function shift(d: number) {
    setView((v) => {
      const m = v.m + d
      if (m < 0) return { y: v.y - 1, m: 11 }
      if (m > 11) return { y: v.y + 1, m: 0 }
      return { y: v.y, m }
    })
  }

  function dotColor(t: Task): string {
    return t.projectId ? projectColor(projectMap.get(t.projectId)?.color ?? 'slate').dot : 'var(--dot-none)'
  }

  return (
    <div>
      <ScreenHeader
        subtitle="Plan your month"
        title="Calendar"
        action={
          <div className="flex items-center gap-0.5">
            <Button variant="ghost" size="icon" onClick={() => shift(-1)} aria-label="Previous month">
              <ChevronLeft className="size-5" />
            </Button>
            <span className="w-28 text-center text-sm font-semibold md:w-32">
              {monthName(view.m)} {view.y}
            </span>
            <Button variant="ghost" size="icon" onClick={() => shift(1)} aria-label="Next month">
              <ChevronRight className="size-5" />
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-medium text-muted-foreground">
        {WEEKDAY_HEADERS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((c) => {
          const dayTasks = byDate.get(c.iso) ?? []
          const isSel = c.iso === selected
          return (
            <DayContextMenu key={c.iso} iso={c.iso} today={today}>
              <button
                onClick={() => {
                  onSelect(c.iso)
                  // A day from the next or previous month brings that month up.
                  if (!c.inMonth) {
                    const d = fromISODate(c.iso)
                    setView({ y: d.getFullYear(), m: d.getMonth() })
                  }
                }}
                className={cn(
                  'flex aspect-square flex-col items-center rounded-xl border p-1 active:bg-accent',
                  isSel
                    ? 'border-foreground/25 bg-accent'
                    : 'border-transparent hover:bg-accent/60 data-open:bg-accent/60',
                  !c.inMonth && 'opacity-40',
                )}
              >
                <span
                  className={cn(
                    'num flex size-7 items-center justify-center rounded-full text-[13px]',
                    c.isToday && 'bg-brand font-semibold text-brand-foreground',
                    isSel && !c.isToday && 'font-semibold',
                  )}
                >
                  {c.day}
                </span>
                {dayTasks.length > 0 && (
                  <span className="mt-auto flex items-center gap-0.5 pb-0.5">
                    {dayTasks.slice(0, 3).map((t) => (
                      <span key={t.id} className="size-1.5 rounded-full" style={{ backgroundColor: dotColor(t) }} />
                    ))}
                    {/* Three dots read the same as forty otherwise. */}
                    {dayTasks.length > 3 && (
                      <span className="num text-[9px] leading-none font-medium text-muted-foreground">
                        +{dayTasks.length - 3}
                      </span>
                    )}
                  </span>
                )}
              </button>
            </DayContextMenu>
          )
        })}
      </div>

      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            {relativeDayLabel(selected, today)}{' '}
            {/* A day far enough off has no name, so its label is already the date. */}
            {relativeDayLabel(selected, today) !== formatDayShort(selected, today) && (
              <span className="num font-normal text-muted-foreground">· {formatDayShort(selected, today)}</span>
            )}
          </h2>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => open({ defaults: { dueDate: selected } })}>
            <Plus className="size-3.5" /> Add
          </Button>
        </div>
        {selectedTasks.length > 0 ? (
          <TaskList tasks={selectedTasks} mode="none" showProject parentLookup={byId} leaving={leaving} />
        ) : (
          <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
            Nothing planned for this day.
          </div>
        )}
      </div>

      {/* Tasks planned for the selected day's week as a whole. */}
      {weekTasks.length > 0 && (
        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              {relativeWeekLabel(selectedWeek, today)}{' '}
              <span className="num font-normal text-muted-foreground">· {formatWeekRange(selectedWeek, today)}</span>
            </h2>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => open({ defaults: { dueWeek: selectedWeek } })}
            >
              <Plus className="size-3.5" /> Add
            </Button>
          </div>
          <TaskList tasks={weekTasks} mode="none" showProject parentLookup={byId} />
        </div>
      )}
    </div>
  )
}

// Right-click (or long-press) a day to add a task on it, or for its week,
// without selecting it first.
function DayContextMenu({ iso, today, children }: { iso: string; today: string; children: React.ReactElement }) {
  const { open } = useTaskEditor()
  const week = startOfWeek(iso)
  // "for next week" while it has a name, "for Oct 12–18" further out.
  const named = Math.abs(diffDays(startOfWeek(today), week)) <= 7
  const when = named ? relativeWeekLabel(week, today).toLowerCase() : formatWeekRange(week, today)
  return (
    <PressMenu
      title={formatDayShort(iso, today)}
      heading={formatDayShort(iso, today)}
      groups={[
        [
          {
            label: `New task on ${formatDayShort(iso, today)}`,
            icon: <Plus />,
            movesFocus: true,
            onSelect: () => open({ defaults: { dueDate: iso } }),
          },
          {
            label: `New task for ${when}`,
            icon: <CalendarRange />,
            movesFocus: true,
            onSelect: () => open({ defaults: { dueWeek: week } }),
          },
        ],
      ]}
    >
      {children}
    </PressMenu>
  )
}
