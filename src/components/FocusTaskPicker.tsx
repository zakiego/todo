import { useMemo, useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { Check, ChevronDown, Circle, CircleCheck, CircleDot, Search, Sparkles, Target, X } from 'lucide-react'
import { toast } from 'sonner'
import { BottomSheet } from '@/components/BottomSheet'
import { ProjectDot } from '@/components/pills'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useProjects, useTagMap, useTasks } from '@/hooks/queries'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { TITLE_MAX } from '@/lib/constants'
import { todayISO } from '@/lib/date'
import { MAX_FOCUS_TASKS } from '@/lib/focus'
import { onToday } from '@/lib/screen-filters'
import { searchTasks } from '@/lib/task-search'
import type { Project } from '@/lib/types'
import { cn } from '@/lib/utils'

/** How many of the tasks that are neither started nor on Today to list unasked. */
const REST_LIMIT = 30
/** The most lines the chip takes for a session on several tasks. */
const CHIP_LINES = 4

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i])

// What a session is for: one or more open tasks, or a few words of your own.
// With nothing typed, the tasks you most likely mean come first: the ones it's
// on already, what's in progress, then what's due today, then the rest. Typing
// searches every open task the way the search sheet does, and offers the words
// themselves as the last choice. A sheet on a phone, a popover under the chip
// on desktop.
//
// A tap ticks a task or unticks it, and the picker stays open for more. The
// ticks go out once, when it closes (Done, a tap outside, Esc, a swipe down),
// so a live session gets one write however many you tick, and a tick you take
// back never starts its task. "No task" and the typed words choose at once.
export function FocusTaskPicker({
  taskIds,
  label,
  onPick,
  children,
}: {
  taskIds: string[]
  label: string
  /** The tasks picked, or none with the free label (empty for nothing). */
  onPick: (taskIds: string[], label: string) => void
  /** The trigger. */
  children: React.ReactElement
}) {
  const desktop = useIsDesktop()
  const [open, setOpen] = useState(false)
  const [ticked, setTicked] = useState<string[]>([])
  function openChange(next: boolean) {
    if (next) setTicked(taskIds)
    else if (!sameIds(ticked, taskIds)) onPick(ticked, '')
    setOpen(next)
  }
  // A choice that isn't ticks: it replaces them.
  const choose = (ids: string[], text: string) => {
    setOpen(false)
    onPick(ids, text)
  }
  const toggle = (id: string) => {
    if (ticked.includes(id)) return setTicked(ticked.filter((t) => t !== id))
    if (ticked.length >= MAX_FOCUS_TASKS) return void toast(`Up to ${MAX_FOCUS_TASKS} tasks at a time`)
    setTicked([...ticked, id])
  }
  // On a phone the keyboard would cover half the list you mostly pick from, so
  // only desktop starts in the search field. Not gated on `open`: a closed sheet
  // or popover drops its content anyway, and a closing one still shows the pick.
  const body = (
    <PickerBody
      taskIds={taskIds}
      label={label}
      ticked={ticked}
      onToggle={toggle}
      onChoose={choose}
      onDone={() => openChange(false)}
      autoFocus={desktop}
    />
  )

  if (desktop) {
    return (
      <Popover open={open} onOpenChange={openChange}>
        <PopoverTrigger render={children} />
        <PopoverContent align="center" className="[--list-height:var(--available-height)] w-80 overflow-hidden p-0" aria-label="Focus on">
          {body}
        </PopoverContent>
      </Popover>
    )
  }
  return (
    <>
      {renderElement('button', { onClick: () => openChange(true) }, children)}
      <BottomSheet open={open} onOpenChange={openChange} title="Focus on" className="h-[85dvh]">
        {body}
      </BottomSheet>
    </>
  )
}

/**
 * The picker's trigger: the task it's on, or the words typed instead. Several
 * tasks get a line each, so the second one doesn't hide behind a count.
 * `titles` is what focusTitles gives for the session.
 */
export function FocusTaskChip({
  titles,
  onTasks,
  placeholder,
  className,
  ...props
}: React.ComponentProps<'button'> & {
  titles: string[]
  /** Whether the titles are tasks rather than typed words. */
  onTasks: boolean
  placeholder: string
}) {
  const [first] = titles
  if (titles.length > 1) {
    // Past the last line, one line counts the rest: never "+1 more" for a
    // task that would have fit in its place.
    const lines = titles.length > CHIP_LINES ? titles.slice(0, CHIP_LINES - 1) : titles
    const rest = titles.length - lines.length
    return (
      <button
        type="button"
        title={titles.join('\n')}
        aria-label={`Focus on ${titles.join(', ')}`}
        {...props}
        className={cn(
          'inline-flex max-w-full items-center gap-3 rounded-2xl border border-border bg-card py-2.5 pl-4 pr-3 text-left text-sm font-medium shadow-xs transition-[scale] duration-150 ease-out-quint hover:bg-accent/60 active:scale-[0.98]',
          className,
        )}
      >
        <span className="flex min-w-0 flex-col gap-1.5">
          {lines.map((title, i) => (
            <span key={i} className="flex items-center gap-2">
              <CircleDot className="size-4 shrink-0 text-in-progress" />
              <span className="truncate">{title}</span>
            </span>
          ))}
          {rest > 0 && <span className="pl-6 text-xs text-muted-foreground">+{rest} more</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
    )
  }
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'inline-flex h-10 max-w-full items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium shadow-xs transition-[scale] duration-150 ease-out-quint hover:bg-accent/60 active:scale-[0.97]',
        className,
      )}
    >
      {onTasks ? (
        <CircleDot className="size-4 shrink-0 text-in-progress" />
      ) : (
        <Target className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className={cn('truncate', !first && 'text-muted-foreground')}>{first || placeholder}</span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

function PickerBody({
  taskIds,
  label,
  ticked,
  onToggle,
  onChoose,
  onDone,
  autoFocus,
}: {
  taskIds: string[]
  label: string
  ticked: string[]
  onToggle: (id: string) => void
  onChoose: (taskIds: string[], label: string) => void
  onDone: () => void
  autoFocus: boolean
}) {
  const [query, setQuery] = useState('')
  // What it was on when the picker opened, listed first. Held from then on, so
  // a row stays where it is as you tick and untick it.
  const [pinned] = useState(taskIds)
  const { tasks } = useTasks()
  const projects = useProjects()
  const tagMap = useTagMap()
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const q = query.trim()
  const sections = useMemo(() => {
    const open = tasks.filter((t) => !t.completed)
    if (q) return [{ label: '', tasks: searchTasks(open, projects, q, tagMap) }]
    const today = todayISO()
    const byId = new Map(tasks.map((t) => [t.id, t]))
    const current = pinned.flatMap((id) => byId.get(id) ?? [])
    const others = open.filter((t) => !pinned.includes(t.id))
    const working = others.filter((t) => t.status === 'in_progress')
    const due = others.filter((t) => t.status !== 'in_progress' && onToday(t, today))
    const rest = others.filter((t) => t.status !== 'in_progress' && !onToday(t, today)).slice(0, REST_LIMIT)
    return [
      { label: 'Selected', tasks: current },
      { label: 'In progress', tasks: working },
      { label: 'Today', tasks: due },
      { label: 'Other tasks', tasks: rest },
    ].filter((s) => s.tasks.length)
  }, [tasks, projects, tagMap, q, pinned])
  const first = sections[0]?.tasks[0]

  return (
    <div className="flex h-full flex-col md:max-h-[min(28rem,var(--list-height))]">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 pb-3 md:px-3 md:py-2.5">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            // Enter ticks the first match and clears the search for the next
            // one; with nothing typed, it's Done.
            if (!q) onDone()
            else if (first) {
              onToggle(first.id)
              setQuery('')
            } else onChoose([], q)
          }}
          type="search"
          enterKeyHint="go"
          maxLength={TITLE_MAX}
          placeholder="Search tasks, or type what you'll do"
          aria-label="Focus on"
          // 16px on a touch screen, or iOS zooms the page when it takes focus.
          className="h-9 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground/60 md:h-7 pointer-fine:text-sm"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {(taskIds.length > 0 || label) && !q && (
          <PickRow icon={<X />} title="No task" onSelect={() => onChoose([], '')} />
        )}
        {sections.map((s) => (
          <div key={s.label || 'results'}>
            {s.label && (
              <p className="px-4 pb-1 pt-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:px-3">
                {s.label}
              </p>
            )}
            {s.tasks.map((t) => (
              <PickRow
                key={t.id}
                icon={
                  t.completed ? (
                    <CircleCheck />
                  ) : t.status === 'in_progress' ? (
                    <CircleDot className="text-in-progress" />
                  ) : (
                    <Circle />
                  )
                }
                title={t.title}
                meta={<ProjectMeta project={t.projectId ? projectMap.get(t.projectId) : undefined} />}
                selected={ticked.includes(t.id)}
                toggles
                onSelect={() => onToggle(t.id)}
              />
            ))}
          </div>
        ))}
        {q && (
          <PickRow
            icon={<Sparkles />}
            title={`Just focus on “${q}”`}
            selected={!taskIds.length && label === q}
            onSelect={() => onChoose([], q)}
          />
        )}
        {!q && sections.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            No open tasks. Type what you'll work on instead.
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border px-4 pt-3 md:px-3 md:py-2">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground md:text-xs">
          {ticked.length ? `${ticked.length} ${ticked.length === 1 ? 'task' : 'tasks'}` : 'Pick one or more'}
        </span>
        <Button className="h-11 rounded-full px-6 md:h-8 md:px-4" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  )
}

function ProjectMeta({ project }: { project?: Project }) {
  return (
    <span className="inline-flex items-center gap-1">
      {project && <ProjectDot color={project.color} />}
      {project?.name ?? 'Inbox'}
    </span>
  )
}

function PickRow({
  icon,
  title,
  meta,
  selected = false,
  toggles = false,
  onSelect,
}: {
  icon?: React.ReactNode
  title: string
  meta?: React.ReactNode
  selected?: boolean
  /** A tick that comes and goes, rather than a choice that closes the picker. */
  toggles?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={toggles ? selected : undefined}
      onClick={onSelect}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left hover:bg-accent/60 active:bg-accent md:min-h-10 md:px-3 md:py-1.5"
    >
      {icon && (
        <span className="flex size-[18px] shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-[15px] md:text-sm', selected && 'font-semibold')}>{title}</span>
        {meta && <span className="mt-0.5 flex text-[11px] text-muted-foreground">{meta}</span>}
      </span>
      {selected && <Check className="size-4 shrink-0" />}
    </button>
  )
}
