import type * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn, formatCount } from '@/lib/utils'

// A list section header: label (+ count), with optional right meta. A dot only
// shows a thing's own color (a project, a tag, a priority), so a date heading has
// none; `alert` turns the label red instead, for Overdue. `reserveDot` keeps the
// dot's room on a header without one (Inbox among projects), so the labels line
// up. A long label or meta (a sub-project's path) truncates instead of wrapping.
// Pass `collapsed` (plus button props, e.g. via a CollapsibleTrigger) to render
// the interactive variant, a full-width toggle with a state chevron.
// `variant="sub"` is the second level of a two-level grouping ("Project, then
// due date"): same shape, quieter, so the level above stays the headline.
export type SectionHeaderVariant = 'section' | 'sub'

const STYLE: Record<SectionHeaderVariant, { row: string; dot: string; label: string; muted: string; chevron: string }> = {
  section: {
    row: 'px-1 pb-1.5',
    dot: 'size-2',
    label: 'text-[13px] font-semibold tracking-tight',
    muted: 'text-xs text-muted-foreground',
    chevron: 'size-3.5',
  },
  sub: {
    row: 'px-1 pb-1',
    dot: 'size-1.5',
    label: 'text-[11px] font-medium uppercase tracking-wider text-muted-foreground',
    muted: 'text-[11px] text-muted-foreground/70',
    chevron: 'size-3',
  },
}

export function SectionHeader({
  label,
  tone,
  count,
  meta,
  className,
  collapsed,
  variant = 'section',
  alert,
  reserveDot,
  ...buttonProps
}: {
  label: string
  tone?: string
  count?: number
  meta?: string
  className?: string
  collapsed?: boolean
  variant?: SectionHeaderVariant
  alert?: boolean
  reserveDot?: boolean
} & React.ComponentProps<'button'>) {
  const s = STYLE[variant]
  const dot = tone ? (
    <span className={cn('shrink-0 rounded-full', s.dot)} style={{ backgroundColor: tone }} />
  ) : reserveDot ? (
    <span aria-hidden className={cn('shrink-0', s.dot)} />
  ) : null
  const labelCls = cn('truncate', s.label, alert && 'text-overdue')
  // The second level sits inside the first's section, so it heads one level down.
  const Heading = variant === 'sub' ? 'h3' : 'h2'

  if (collapsed === undefined) {
    return (
      <div className={cn('flex items-center justify-between gap-3', s.row, className)}>
        <div className="flex min-w-0 items-center gap-2">
          {dot}
          <Heading className={labelCls}>{label}</Heading>
          {count != null && count > 0 && <span className={cn('num shrink-0', s.muted)}>{formatCount(count)}</span>}
        </div>
        {meta && <span className={cn('num truncate', s.muted)}>{meta}</span>}
      </div>
    )
  }

  return (
    <Heading className={className}>
      <button
        type="button"
        className={cn('group flex w-full items-center justify-between gap-3 text-left active:opacity-60', s.row)}
        {...buttonProps}
      >
        <span className="flex min-w-0 items-center gap-2">
          {dot}
          <span className={labelCls}>{label}</span>
          {count != null && count > 0 && <span className={cn('num shrink-0', s.muted)}>{formatCount(count)}</span>}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          {meta && <span className={cn('num truncate', s.muted)}>{meta}</span>}
          <ChevronDown
            className={cn(
              'shrink-0 text-muted-foreground/60 transition-transform duration-200 group-hover:text-foreground',
              s.chevron,
              collapsed && '-rotate-90',
            )}
          />
        </span>
      </button>
    </Heading>
  )
}
