import { memo, useLayoutEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  Clock3,
  CornerDownRight,
  Trash2,
} from 'lucide-react'
import { pauseOffscreen } from '@/lib/offscreen'
import { takeArrival } from '@/lib/arriving-rows'
import { finishDeleteFold } from '@/lib/pending-deletes'
import { COLLAPSE_MS, finishCollapse } from '@/lib/recently-completed'
import { cn, formatCount } from '@/lib/utils'
import { PRIORITY_META } from '@/lib/constants'
import { formatTime, formatWeekRange, relativeDayLabel, relativeWeekLabel } from '@/lib/date'
import { useDragRole } from '@/hooks/useDragRole'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useRowDrag } from '@/hooks/useRowDrag'
import { useSelection } from '@/hooks/useSelection'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useToday } from '@/hooks/useToday'
import { toggleSelected } from '@/lib/selection'
import type { Project, Tag, Task } from '@/lib/types'
import { DatePicker } from './DatePicker'
import { LinkFavicon } from './LinkFavicon'
import { SelectionMark } from './SelectionBar'
import { SwipeRow } from './SwipeRow'
import { TaskCheckbox } from './TaskCheckbox'
import { TaskContextMenu } from './TaskContextMenu'
import {
  BlockedPill,
  CancelledPill,
  InProgressPill,
  PriorityFlag,
  ProgressCount,
  ProjectPill,
  TagPill,
} from './pills'

/** How many tags a row shows. The editor has the full list. */
const ROW_TAGS = 3

interface TaskRowProps {
  task: Task
  project?: Project
  /** The task's tags, looked up once by the list. */
  tags?: Tag[]
  /** When set, a breadcrumb to the parent task is shown above the title. */
  parent?: Task
  /** Whether its sub-tasks show: a chevron at the row's right edge. Unset without any. */
  childrenOpen?: boolean
  onToggleChildren?: (id: string) => void
  onToggle: (task: Task, completed: boolean) => void
  onOpen: (task: Task) => void
  showDate?: boolean
  /** Collapse the row out: a just-ticked task at the end of its grace period. */
  leaving?: boolean
}

// The list makes `tags` afresh each time it renders. The rest of the props hold
// still unless something about this row changed, so a write to one task renders
// that task's row and not all of them.
const sameRow = (a: TaskRowProps, b: TaskRowProps) => {
  const { tags: aTags = [], ...aRest } = a
  const { tags: bTags = [], ...bRest } = b
  if (aTags.length !== bTags.length || aTags.some((t, i) => t !== bTags[i])) return false
  const keys = Object.keys(aRest) as (keyof typeof aRest)[]
  return keys.length === Object.keys(bRest).length && keys.every((k) => aRest[k] === bRest[k])
}

export const TaskRow = memo(function TaskRow({
  task,
  project,
  tags = [],
  parent,
  childrenOpen,
  onToggleChildren,
  onToggle,
  onOpen,
  showDate = false,
  leaving = false,
}: TaskRowProps) {
  const selection = useSelection()
  const picked = selection.ids.has(task.id)
  // The Simple interface keeps a row to a plain checkbox and the title. The
  // rest stays on the task for Standard.
  const simple = useSimpleInterface()
  const today = useToday()
  // Drag the row onto another task to make it that task's sub-task. A closed
  // row has nothing to nest, and a row on its way out or being picked for a
  // bulk edit is busy with something else.
  const drag = useRowDrag(task, { disabled: selection.active || task.completed || leaving })
  const role = useDragRole(task.id)
  const meta = PRIORITY_META[task.priority]
  const firstLink = task.links[0]
  const cancelled = task.status === 'cancelled'
  const inProgress = task.status === 'in_progress'
  // An in-progress row's gold frame, which Simple does without.
  const framed = inProgress && !simple
  const hasMeta =
    !simple &&
    (cancelled ||
      inProgress ||
      task.blocked ||
      !!project ||
      !!meta.token ||
      tags.length > 0 ||
      task.subtaskTotal > 0 ||
      task.childTotal > 0 ||
      task.links.length > 0 ||
      (showDate && !!(task.dueDate || task.dueWeek)))

  const row = (
    <div
      role="button"
      tabIndex={0}
      data-task-id={task.id}
      aria-pressed={selection.active ? picked : undefined}
      onClick={() => (selection.active ? toggleSelected(task.id) : onOpen(task))}
      onKeyDown={(e) => {
        // Only the row itself opens the editor, let inner controls (checkbox,
        // expand chevron) handle their own keys without also opening it.
        if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(task)
      }}
      {...drag.props}
      className={cn(
        // Pressing the checkbox or a tag presses that, not the whole row.
        'group relative flex cursor-pointer items-start gap-3 rounded-lg py-2.5 not-has-[button:active,a:active]:active:bg-accent/60 hover:bg-accent/60 data-open:bg-accent/60',
        // An in-progress row is 6px wider on each side (FoldAway's `framed`) and
        // pads its content back in by the same, so its border clears the
        // checkbox without the checkbox leaving the column every row lines up on.
        framed ? 'pl-2.5 pr-3.5' : 'pl-1 pr-2',
        picked && 'bg-brand/10 hover:bg-brand/10',
        role === 'source' && 'opacity-40',
        // Under pointer capture `hover:` stops following the pointer, so the
        // row that would take the drop says so itself.
        role === 'target' && 'bg-brand/10 ring-2 ring-brand/50',
      )}
    >
      {/* The task you're on: a gold frame with a light running round it. Drawn
          inside the row's own box, since a phone row sits in SwipeRow's
          overflow-hidden. It goes the moment the task is ticked, stopped or
          cancelled, with the status. */}
      {framed && <span ref={pauseOffscreen} aria-hidden className="live-border" />}
      {/* A box exactly one title line tall with the circle centred in it, so the
          circle lands on the title's own optical centre instead of hanging off
          the row's top edge. `1lh` reads the type set right here, which is the
          title's (15px / leading-snug). */}
      <div className="flex h-[1lh] shrink-0 items-center text-[15px] leading-snug">
        {selection.active ? (
          <SelectionMark selected={picked} />
        ) : (
          <TaskCheckbox
            checked={task.completed}
            cancelled={cancelled}
            inProgress={inProgress && !simple}
            tint={simple ? null : meta.token}
            onCheckedChange={(c) => onToggle(task, c)}
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {parent && !simple && (
          <p className="mb-0.5 flex items-center gap-1 text-[11px] text-muted-foreground/80">
            <CornerDownRight className="size-3 shrink-0" />
            <span dir="auto" className="truncate">
              {parent.title}
            </span>
          </p>
        )}
        <div className="flex items-baseline gap-2">
          {task.dueTime && !simple && (
            <span className="num shrink-0 text-xs text-muted-foreground">{formatTime(task.dueTime)}</span>
          )}
          {/* Two lines, not one: `truncate` cut a title at about 30 characters
              on a 375px screen. */}
          <span
            dir="auto"
            className={cn(
              'line-clamp-2 [overflow-wrap:anywhere] text-[15px] font-medium leading-snug',
              task.completed && 'text-muted-foreground line-through',
            )}
          >
            {task.title}
          </span>
        </div>
        {task.notes && !simple && (
          <p
            dir="auto"
            className={cn('mt-0.5 line-clamp-1 text-[13px] text-muted-foreground', task.completed && 'line-through')}
          >
            {task.notes}
          </p>
        )}
        {hasMeta && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {showDate && task.dueDate && (
              <span className="num inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <CalendarDays className="size-3" />
                {relativeDayLabel(task.dueDate, today)}
              </span>
            )}
            {showDate && task.dueWeek && (
              <span
                className="num inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
                title={formatWeekRange(task.dueWeek, today)}
              >
                <CalendarRange className="size-3" />
                {relativeWeekLabel(task.dueWeek, today)}
              </span>
            )}
            {inProgress && <InProgressPill />}
            {cancelled && <CancelledPill reason={task.cancelReason} />}
            {task.blocked && <BlockedPill count={task.openBlockers ?? task.blockedBy.length} />}
            {project && <ProjectPill project={project} />}
            <PriorityFlag priority={task.priority} />
            {task.childTotal > 0 && (
              <ProgressCount done={task.childDone} total={task.childTotal} label="sub-tasks" />
            )}
            {task.subtaskTotal > 0 && (
              <ProgressCount done={task.subtaskDone} total={task.subtaskTotal} label="checklist items" />
            )}
            {firstLink && (
              <span
                className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-muted-foreground"
                title={firstLink.title}
              >
                <LinkFavicon link={firstLink} className="size-3.5 shrink-0 rounded-[3px]" />
                <span className="max-w-[10rem] truncate">{firstLink.title}</span>
                {task.links.length > 1 && <span className="num shrink-0">+{task.links.length - 1}</span>}
              </span>
            )}
            {/* A chip opens its tag's page, except while rows are being picked. */}
            {tags.slice(0, ROW_TAGS).map((t) => (
              <TagPill key={t.id} tag={t} linked={!selection.active} />
            ))}
            {tags.length > ROW_TAGS && (
              <span
                className="num text-[11px] font-medium text-muted-foreground"
                title={tags.slice(ROW_TAGS).map((t) => `#${t.name}`).join(' ')}
              >
                +{formatCount(tags.length - ROW_TAGS)}
              </span>
            )}
          </div>
        )}
      </div>
      {childrenOpen !== undefined && (
        // Centred on the title's line the same way the checkbox is, so the two
        // ends of the row sit level.
        <div className="flex h-[1lh] shrink-0 items-center text-[15px] leading-snug">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleChildren?.(task.id)
            }}
            aria-label={childrenOpen ? 'Collapse sub-tasks' : 'Expand sub-tasks'}
            aria-expanded={childrenOpen}
            // after: grows the 22px chevron to a 38px touch target.
            className="relative -mr-2 flex size-[22px] shrink-0 items-center justify-center text-muted-foreground/60 transition-colors after:absolute after:-inset-2 hover:text-foreground active:text-foreground"
          >
            <ChevronDown className={cn('size-4 transition-transform duration-200', !childrenOpen && '-rotate-90')} />
          </button>
        </div>
      )}
    </div>
  )

  // While tasks are being picked the row is one big checkbox: no swipe, no
  // long-press menu, and a tap adds it to the selection.
  if (selection.active)
    return (
      <FoldAway id={task.id} leaving={leaving} framed={framed}>
        {row}
      </FoldAway>
    )

  return (
    <FoldAway id={task.id} leaving={leaving} framed={framed}>
      <Swipeable task={task} onToggle={onToggle}>
        {/* Right-click or long-press opens the row's quick-action menu. The row
            stays lit while it's open. */}
        <TaskContextMenu task={task} onToggle={onToggle} onOpen={onOpen} onLift={drag.lift}>
          {row}
        </TaskContextMenu>
      </Swipeable>
    </FoldAway>
  )
}, sameRow)

// On a phone, swipe a row right to complete it and left for Schedule and
// Delete, the two edits that otherwise mean opening a menu first. A mouse
// gets nothing: it has the row's right-click menu.
function Swipeable({
  task,
  onToggle,
  children,
}: {
  task: Task
  onToggle: (task: Task, completed: boolean) => void
  children: React.ReactNode
}) {
  const desktop = useIsDesktop()
  const actions = useTaskActions()
  const simple = useSimpleInterface()
  // Null until it's first asked for, so a long list doesn't hold a closed date
  // picker per row.
  const [scheduling, setScheduling] = useState<boolean | null>(null)
  if (desktop) return <>{children}</>
  return (
    <>
      <SwipeRow
        onSwipeRight={() => onToggle(task, !task.completed)}
        swipeRightIcon={<Check className="size-5 stroke-[3]" />}
        swipeRightClassName="bg-dot-later"
        // The Simple interface has no dates to set, so Delete alone.
        actions={[
          ...(simple
            ? []
            : [
                {
                  key: 'schedule',
                  label: 'Schedule',
                  icon: <Clock3 className="size-[18px]" />,
                  className: 'bg-brand text-brand-foreground',
                  onSelect: () => setScheduling(true),
                },
              ]),
          {
            key: 'delete',
            label: 'Delete',
            icon: <Trash2 className="size-[18px]" />,
            className: 'bg-destructive text-white',
            leaves: true,
            onSelect: () => actions.remove(task),
          },
        ]}
      >
        {children}
      </SwipeRow>
      {scheduling !== null && (
        <DatePicker
          open={scheduling}
          onOpenChange={setScheduling}
          value={{ date: task.dueDate, week: task.dueWeek }}
          onChange={(due) => actions.reschedule(task, due)}
        />
      )}
    </>
  )
}

// What sits below a row and on screen: its following siblings, then its parent's,
// and so on up to the page. Moving these moves everything under the row at once,
// divider and section headers included. A list's far end stays put: it's off
// screen, and the walk stops at the first sibling past the fold. `reach` counts
// in what starts that far above its spot: a row arriving pulls up what's below
// by its height, so the first one past the fold starts on screen.
function onScreenBelow(row: HTMLElement, reach = 0): Element[] {
  const below: Element[] = []
  for (let el: Element | null = row; el && el.tagName !== 'MAIN'; el = el.parentElement) {
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) {
      if (next.getBoundingClientRect().top - reach > window.innerHeight) break
      below.push(next)
    }
  }
  return below
}

// Fades a row out while what's below it slides up into its place, on the
// compositor (opacity and transform), so a busy list can't stutter it. It runs
// for a ticked row once its grace is up, and for a deleted one at once. The
// screen drops the row when the slides end: that's the one layout, and the
// transforms come off with it, so nothing appears to move. Two rows folding at
// once add up (composite: add).
//
// `framed` gives an in-progress row's border its room: 6px past the list on
// each side, and 6px above and below, so two of them stacked at the top of a
// list don't touch (app.css drops the divider between those two). It's out
// here, above SwipeRow, because a phone row's own box is clipped by SwipeRow's
// overflow-hidden. The padding eases in and out with the status, so starting a
// task doesn't jolt the rows below it.
function FoldAway({
  id,
  leaving,
  framed = false,
  children,
}: {
  id: string
  leaving: boolean
  framed?: boolean
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = ref.current
    if (!leaving || !row) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // The app's settle curve (--ease-out-quint in app.css; WAAPI can't read a
    // CSS variable). Row and gap start together, and the row fades in 150ms,
    // before the gap closes at 200ms, so the rows sliding up only cross it
    // while it's faint (a phone row's own background covers even that).
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)'
    const height = row.offsetHeight
    const slides = (reduced ? [] : onScreenBelow(row)).map((el) =>
      el.animate(
        { transform: ['translateY(0)', `translateY(${-height}px)`] },
        { duration: COLLAPSE_MS, easing, fill: 'forwards', composite: 'add' },
      ),
    )
    // Reduce Motion keeps the fade and drops the slide: the rows below wait,
    // then close the gap in one step.
    const fade = row.animate({ opacity: [1, 0] }, { duration: 150, easing, fill: 'forwards' })
    // The row leaves the list when the gap has closed. Undone meanwhile, the
    // row stays and the animation reports it was cancelled.
    ;(slides.at(-1) ?? fade).finished
      .then(() => {
        finishCollapse(id)
        finishDeleteFold(id)
      })
      .catch(() => {})
    return () => {
      fade.cancel()
      for (const slide of slides) slide.cancel()
    }
  }, [id, leaving])
  // The fold played backwards, for a row the user just added or brought back
  // with Undo (lib/arriving-rows.ts): what's below starts where it was and
  // slides down to make room, and the row fades in as the gap opens, a beat
  // after the slide starts so it never lands on top of the rows still moving.
  // Reduce Motion keeps the fade. Nothing cancels it: it's 200ms, it ends at
  // rest, and the row's own fade goes with the row if it unmounts. That also
  // keeps it alive through a dev StrictMode re-run, which can't take it twice.
  //
  // Two cases play no slide. A row arriving above the screen: the browser's
  // scroll anchoring already holds what you're reading still, and a slide would
  // drag it. And the only row in its section: the section's header mounts with
  // it, so the rows below have already jumped by more than the row's height.
  useLayoutEffect(() => {
    const row = ref.current
    if (!row || !takeArrival(id)) return
    const { top, bottom } = row.getBoundingClientRect()
    if (bottom <= 0) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)'
    const height = row.offsetHeight
    const alone = row.closest('section')?.querySelectorAll('[data-fold]').length === 1
    const slides =
      reduced || alone || top < 0
        ? []
        : onScreenBelow(row, height).map((el) =>
            el.animate(
              { transform: [`translateY(${-height}px)`, 'translateY(0)'] },
              { duration: COLLAPSE_MS, easing, composite: 'add' },
            ),
          )
    // The 50ms beat is only there to wait for a slide.
    row.animate({ opacity: [0, 1] }, { duration: 150, delay: slides.length ? 50 : 0, easing, fill: 'backwards' })
  }, [id])
  return (
    <div
      ref={ref}
      data-fold
      data-framed={framed || undefined}
      className={cn('min-w-0 transition-[padding] duration-200 ease-out-quint motion-reduce:transition-none', framed && 'py-1.5')}
    >
      <div className={cn('min-w-0', framed && '-mx-1.5')}>{children}</div>
    </div>
  )
}
