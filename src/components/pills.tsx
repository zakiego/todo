import { Link } from '@tanstack/react-router'
import { Ban, Check, CircleDot, Flag, Lock } from 'lucide-react'
import { cn, formatCount } from '@/lib/utils'
import { PRIORITY_META, projectColor } from '@/lib/constants'
import type { Priority, Project, Tag } from '@/lib/types'

// A small filled dot in a project's accent color.
export function ProjectDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      className={cn('inline-block size-2 shrink-0 rounded-full', className)}
      style={{ backgroundColor: projectColor(color).dot }}
    />
  )
}

// Project chip: colored dot + name, subtle background.
export function ProjectPill({ project, className }: { project: Project; className?: string }) {
  const c = projectColor(project.color)
  return (
    <span
      className={cn(
        'inline-flex max-w-56 min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium',
        className,
      )}
      style={{ backgroundColor: c.soft, color: c.dot }}
      title={project.name}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: c.dot }} />
      <span dir="auto" className="min-w-0 truncate">
        {project.name}
      </span>
    </span>
  )
}

// Priority flag, hidden for 'none'.
export function PriorityFlag({ priority, className }: { priority: Priority; className?: string }) {
  const meta = PRIORITY_META[priority]
  if (!meta.token) return null
  return (
    <span
      className={cn('inline-flex items-center gap-1 text-[11px] font-medium', className)}
      style={{ color: meta.token }}
    >
      <Flag className="size-3 fill-current" />
      {meta.short}
    </span>
  )
}

// "Cancelled" chip, the only status that needs saying out loud (open and done
// are already carried by the checkbox). The reason, when there is one, rides
// along as the label.
export function CancelledPill({ reason, className }: { reason?: string | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground',
        className,
      )}
      title={reason ?? undefined}
    >
      <Ban className="size-3" />
      Cancelled
      {reason && <span className="max-w-[12rem] truncate font-normal">· {reason}</span>}
    </span>
  )
}

// "Blocked" chip, the task is waiting on an open blocker, so it isn't startable
// even though it's open and maybe overdue.
export function BlockedPill({ count, className }: { count: number; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground',
        className,
      )}
      title={`Waiting on ${formatCount(count)} unfinished task${count === 1 ? '' : 's'}`}
    >
      <Lock className="size-3" />
      Blocked
    </span>
  )
}

// "In progress" chip, the task you're working on right now. Same neutral pill
// as the others, with the marker's gold on the icon so it matches its checkbox.
export function InProgressPill({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground',
        className,
      )}
    >
      <CircleDot className="size-3 text-in-progress" />
      In progress
    </span>
  )
}

// "1/3" for a task's pieces: its sub-tasks, or its checklist items. The
// fraction alone is one glyph apart ("0/1" vs "1/1"), so the count rides a
// donut that fills as the pieces get ticked, and a finished set swaps the donut
// for the same filled check the row's own checkbox uses.
export function ProgressCount({
  done,
  total,
  label,
  className,
}: {
  done: number
  total: number
  /** Plural noun for the tooltip: "sub-tasks", "checklist items". */
  label: string
  className?: string
}) {
  const complete = total > 0 && done >= total
  return (
    <span
      className={cn(
        'num inline-flex items-center gap-1 text-[11px] font-medium',
        complete ? 'text-dot-later' : 'text-muted-foreground',
        className,
      )}
      title={`${formatCount(done)} of ${formatCount(total)} ${total === 1 ? label.slice(0, -1) : label} done`}
    >
      {complete ? (
        <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-dot-later">
          <Check className="size-2 stroke-[4] text-background" />
        </span>
      ) : (
        <Donut done={done} total={total} />
      )}
      {formatCount(done)}/{formatCount(total)}
    </span>
  )
}

// The ring itself: a faint track with the done share drawn over it, starting at
// twelve o'clock. Animated, so ticking the last item closes the ring.
function Donut({ done, total }: { done: number; total: number }) {
  const circumference = 2 * Math.PI * 5
  const share = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0
  return (
    <svg viewBox="0 0 14 14" className="size-3.5 shrink-0" aria-hidden="true">
      <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.3" />
      <circle
        cx="7"
        cy="7"
        r="5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - share)}
        transform="rotate(-90 7 7)"
        className="transition-[stroke-dashoffset] duration-300 ease-out"
      />
    </svg>
  )
}

// Tag chip: the # in the tag's color, then its name. `linked` makes it a link
// to the tag's page that keeps the tap to itself, as the row's checkbox does,
// so the row under it doesn't open as well. The after: overlay grows the short
// pill's hit area without moving it.
export function TagPill({ tag, linked = false, className }: { tag: Tag; linked?: boolean; className?: string }) {
  const cls = cn(
    'inline-flex max-w-full min-w-0 items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground',
    className,
  )
  const body = (
    <>
      <span aria-hidden className="shrink-0" style={{ color: projectColor(tag.color).dot }}>
        #
      </span>
      <span dir="auto" className="min-w-0 truncate">
        {tag.name}
      </span>
    </>
  )
  if (!linked) return <span className={cls}>{body}</span>
  return (
    <Link
      to="/tags/$tagId"
      params={{ tagId: tag.id }}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        cls,
        'relative transition-colors after:absolute after:-inset-x-1 after:-inset-y-2 hover:text-foreground active:text-foreground',
      )}
    >
      {body}
    </Link>
  )
}
