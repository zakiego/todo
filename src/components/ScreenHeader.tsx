import { useEffect, useRef } from 'react'
import { clearScreenTitle, setScreenTitle, setTitleCollapsed } from '@/lib/screen-title'
import { cn } from '@/lib/utils'

export function ScreenHeader({
  title,
  subtitle,
  dot,
  action,
  titleField,
  className,
}: {
  /** The screen's name, which the phone's top bar takes over. */
  title: string
  /** Something to edit the title with, drawn in its place (a notebook's name). */
  titleField?: React.ReactNode
  /** A line above the title: a string, or markup such as a breadcrumb. */
  subtitle?: React.ReactNode
  dot?: string
  action?: React.ReactNode
  className?: string
}) {
  const heading = useRef<HTMLHeadingElement>(null)

  // The phone's top bar takes over the title once this scrolls under it, so the
  // screen keeps its name without spending a line of the list on it.
  useEffect(() => {
    setScreenTitle(title)
    const el = heading.current
    if (!el) return
    // The bar is taller than 56px on a notched iPhone (it pads itself by the
    // safe-area inset), and a hardcoded margin made the title swap early, while
    // the heading was still in plain sight.
    const bar = document.querySelector('[data-topbar]')?.getBoundingClientRect().height ?? 56
    const observer = new IntersectionObserver(([entry]) => setTitleCollapsed(!entry.isIntersecting), {
      rootMargin: `-${Math.round(bar)}px 0px 0px 0px`,
      threshold: 0,
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      clearScreenTitle(title)
    }
  }, [title])

  return (
    <div className={cn('mb-6 flex items-end justify-between gap-4', className)}>
      {/* flex-1: a title field has no width of its own to wrap at. */}
      <div className="min-w-0 flex-1">
        {/* The line is there even with no subtitle: ScreenSkeleton draws it, and a
            subtitle that comes with data (a count, a breadcrumb) fills it in, so the
            title never moves. */}
        <div className="num flex min-h-[1lh] items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
          {subtitle && dot && <span className="hidden size-2 rounded-full md:block" style={{ backgroundColor: dot }} />}
          {subtitle}
        </div>
        <h1
          ref={heading}
          dir="auto"
          // Two lines before it gives up: only the top bar has to truncate a name.
          // A title field always shows all of itself, since it's being edited.
          className={cn(
            'mt-0.5 text-[26px] font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere] md:text-3xl',
            !titleField && 'line-clamp-2',
          )}
        >
          {titleField ?? title}
        </h1>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}
