import { useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import type { DialogFinalFocus } from '@ui-sdk/react/dialog'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { haptic } from '@/lib/haptics'
import { createVelocityTracker } from '@/lib/velocity'
import { cn } from '@/lib/utils'

// The phone's menu. A desktop dropdown's 32px rows and hover submenus don't
// work under a thumb, so on a phone the same actions come up as a sheet: 48px
// rows, choices as chips instead of submenus, and a handle you can drag down to
// dismiss.
//
// ui-sdk mounts its content only while it's open or sliding away, so a list of
// 50 rows doesn't run 50 copies of the hooks inside it.
export function BottomSheet({
  open,
  onOpenChange,
  title,
  children,
  className,
  finalFocus,
  instant,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Announced to screen readers; the visible heading is up to `children`. */
  title: string
  children: React.ReactNode
  className?: string
  /** Where focus goes as it closes: `"none"` leaves it where an action put it. */
  finalFocus?: DialogFinalFocus
  /** No open or close motion: for a sheet opened from the keyboard. */
  instant?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useDragToDismiss(ref, () => onOpenChange(false))
  // A body passed while closing is drawn as it is, so a pick shows as the sheet
  // leaves. One a caller drops on close (it has nothing to show without its
  // data) would empty the sheet the moment it starts closing and slide away a
  // bare handle, so the last one stays until the sheet is gone. ui-sdk unmounts
  // the content after its exit, which takes the body with it, and mounts it
  // fresh on the next open.
  const [lastBody, setLastBody] = useState(children)
  if (open && children && children !== lastBody) setLastBody(children)
  const body = children || lastBody
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={ref}
        side="bottom"
        showCloseButton={false}
        instant={instant}
        className={cn('gap-0 overflow-hidden rounded-t-2xl p-0', className)}
        finalFocus={finalFocus}
        {...drag.contentProps}
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <SheetHandle {...drag.handleProps} />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe-footer">
          {body}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** The grabber at the top of a sheet. */
export function SheetHandle(props: React.ComponentProps<'div'>) {
  return (
    <div {...props} className="flex shrink-0 touch-none justify-center py-2.5">
      <span className="h-1 w-9 rounded-full bg-muted-foreground/25" />
    </div>
  )
}

const DISMISS_FRACTION = 0.3
const FLICK_VELOCITY = 0.5 // px per ms

const LOCK_DISTANCE = 10

// Whether anything between a touch and the sheet is scrolled: a downward drag
// there is that list scrolling back, not the sheet leaving. The list can be any
// way down: Search and the pickers scroll an inner one.
function scrolledBetween(from: EventTarget, sheet: Element): boolean {
  for (let el = from instanceof Element ? from : null; el && el !== sheet; el = el.parentElement) {
    if (el.scrollTop > 0) return true
  }
  return false
}

// Drag down to dismiss: past 30% of the sheet's height, or with a flick.
// Anything shorter springs back. The sheet is moved with an inline transform
// while the finger is down. On dismiss it slides out at the finger's speed, its
// open animation is switched off, and it's only closed once the slide ends, so
// ui-sdk unmounts it then.
//
// Two ways in. `handleProps` goes on the grabber, where a drag starts at once.
// `contentProps` goes on the whole sheet, where it has to earn the gesture
// first: the move must be downward, clearly more vertical than horizontal, and
// nothing under the finger scrolled, or it's a scroll and we let go of it.
// That's what lets you flick a sheet away from anywhere on it.
export function useDragToDismiss(
  ref: React.RefObject<HTMLDivElement | null>,
  close: () => void,
) {
  const drag = useRef({
    active: false,
    locked: false,
    startX: 0,
    startY: 0,
    height: 0,
    armed: false,
  })
  const speed = useRef(createVelocityTracker()).current
  // Set while a dismissed sheet slides out: a grab then would fight the exit.
  const exiting = useRef(false)

  const begin = (e: React.PointerEvent, locked: boolean): boolean => {
    if (e.pointerType === 'mouse' && e.button !== 0) return false
    const el = ref.current
    if (!el || exiting.current) return false
    // Measured once here, not on every move: reading it mid-drag would force a
    // layout on each frame.
    drag.current = {
      active: true,
      locked,
      startX: e.clientX,
      startY: e.clientY,
      height: el.getBoundingClientRect().height,
      armed: false,
    }
    speed.reset(e.timeStamp, e.clientY)
    if (locked) el.style.transition = 'none'
    return true
  }

  const track = (e: React.PointerEvent) => {
    const el = ref.current
    const d = drag.current
    if (!d.active || !el) return
    const dy = e.clientY - d.startY
    if (!d.locked) {
      const dx = e.clientX - d.startX
      if (Math.abs(dy) < LOCK_DISTANCE && Math.abs(dx) < LOCK_DISTANCE) return
      // Sideways, upward, or a list that isn't scrolled to the top: not ours.
      if (dy <= 0 || Math.abs(dx) >= Math.abs(dy) || scrolledBetween(e.target, el)) {
        d.active = false
        return
      }
      d.locked = true
      d.startY = e.clientY - LOCK_DISTANCE
      el.style.transition = 'none'
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    const offset = e.clientY - d.startY
    // A tick when letting go would dismiss the sheet.
    const armed = offset > d.height * DISMISS_FRACTION
    if (armed !== d.armed) {
      d.armed = armed
      if (armed) haptic()
    }
    // Down only, an upward drag has nowhere to go, so it just resists.
    el.style.transform = `translateY(${offset > 0 ? offset : offset / 4}px)`
    speed.add(e.timeStamp, e.clientY)
  }

  const finish = (dy: number, velocity: number) => {
    const el = ref.current
    if (!el) return
    if (dy > drag.current.height * DISMISS_FRACTION || velocity > FLICK_VELOCITY) {
      // It leaves at the speed the finger let go with. The drawer curve,
      // cubic-bezier(0.32, 0.72, 0, 1), starts at 2.25x its average speed
      // (0.72 / 0.32), so the duration that matches a flick is 2.25 times
      // what's left over that speed. Past the 400ms cap (a slow flick on a tall
      // sheet) the curve's start is lowered to the finger's speed instead.
      const remaining = Math.max(0, drag.current.height - Math.max(0, dy))
      let curve = '300ms var(--ease-drawer)'
      let ms = 300
      if (velocity > 0.3 && remaining > 0) {
        ms = Math.min(400, Math.max(160, Math.round((2.25 * remaining) / velocity)))
        const y1 = Math.min(0.72, (0.32 * velocity * ms) / remaining)
        // A lowered start with x2 at 0 would still race ahead right after the
        // release, so the capped curve also eases its middle (x2 0.5).
        const x2 = y1 < 0.72 ? 0.5 : 0
        curve = `${ms}ms cubic-bezier(0.32, ${y1.toFixed(3)}, ${x2}, 1)`
      }
      exiting.current = true
      // The scrim leaves with the sheet. With its own transition overridden and
      // its opacity already 0, ui-sdk finds no exit to wait for and drops it.
      const scrim = el.previousElementSibling
      if (scrim instanceof HTMLElement && scrim.dataset.slot === 'dialog-backdrop') {
        scrim.style.transition = `opacity ${curve}`
        scrim.style.opacity = '0'
      }
      el.style.animation = 'none'
      el.style.transition = `transform ${curve}`
      el.style.transform = 'translateY(100%)'
      // Closed when the slide ends, so ui-sdk never unmounts it mid-way.
      let done = false
      const end = () => {
        if (done) return
        done = true
        exiting.current = false
        el.removeEventListener('transitionend', onEnd)
        close()
      }
      const onEnd = (ev: TransitionEvent) => {
        if (ev.target === el && ev.propertyName === 'transform') end()
      }
      el.addEventListener('transitionend', onEnd)
      setTimeout(end, ms + 50)
      return
    }
    el.style.transition = 'transform 0.22s var(--ease-out-quint)'
    el.style.transform = ''
  }

  const release = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d.active) return
    d.active = false
    if (!d.locked) return
    speed.add(e.timeStamp, e.clientY)
    finish(e.clientY - d.startY, speed.velocity(e.timeStamp))
  }

  const cancel = () => {
    const d = drag.current
    if (!d.active) return
    d.active = false
    if (d.locked) finish(0, 0)
  }

  return {
    // The handle sits inside the content, so its events are kept from bubbling
    // into the content's copy of the same handlers.
    handleProps: {
      onPointerDown: (e: React.PointerEvent) => {
        e.stopPropagation()
        if (begin(e, true)) e.currentTarget.setPointerCapture(e.pointerId)
      },
      onPointerMove: (e: React.PointerEvent) => {
        e.stopPropagation()
        track(e)
      },
      onPointerUp: (e: React.PointerEvent) => {
        e.stopPropagation()
        release(e)
      },
      onPointerCancel: (e: React.PointerEvent) => {
        e.stopPropagation()
        cancel()
      },
    },
    contentProps: {
      // Only touch: a mouse drag over the body would fight text selection.
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse') return
        begin(e, false)
      },
      onPointerMove: track,
      onPointerUp: release,
      onPointerCancel: cancel,
    },
  }
}

/** A sheet's heading plus, optionally, a line of context under it. */
export function SheetHeading({ title, meta }: { title: string; meta?: React.ReactNode }) {
  return (
    <div className="px-4 pb-2">
      <p dir="auto" className="line-clamp-2 text-[15px] font-semibold [overflow-wrap:anywhere]">
        {title}
      </p>
      {meta && <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">{meta}</div>}
    </div>
  )
}

/** A labelled group of rows or chips. */
export function SheetSection({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-border py-1.5 first:border-t-0">
      {label && (
        <p className="px-4 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
      )}
      {children}
    </div>
  )
}

/** A full-width action, 48px tall so it's comfortable under a thumb. */
export function SheetRow({
  icon,
  label,
  onSelect,
  destructive = false,
  disabled = false,
  selected = false,
  indent,
  trailing,
  description,
}: {
  icon?: React.ReactNode
  label: string
  onSelect: () => void
  destructive?: boolean
  disabled?: boolean
  /** Marks the chosen option in a list of them. */
  selected?: boolean
  /** Extra left padding, for a tree (sub-projects under their parent). */
  indent?: number
  trailing?: React.ReactNode
  /** A second line under the label: what the option does. */
  description?: string
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      style={indent ? { paddingLeft: 16 + indent } : undefined}
      className={cn(
        'flex w-full items-center gap-3 px-4 text-left text-[15px] active:bg-accent disabled:opacity-50',
        description ? 'min-h-14 py-2' : 'h-12',
        destructive && 'text-destructive',
      )}
    >
      {icon && (
        <span
          className={cn(
            'flex size-[18px] shrink-0 items-center justify-center [&_svg]:size-[18px]',
            !destructive && 'text-muted-foreground',
          )}
        >
          {icon}
        </span>
      )}
      {description ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate', selected && 'font-semibold')}>{label}</span>
          <span className="text-[13px] text-muted-foreground">{description}</span>
        </span>
      ) : (
        <span className={cn('min-w-0 flex-1 truncate', selected && 'font-semibold')}>{label}</span>
      )}
      {trailing}
      {selected && (
        <>
          <Check className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">, selected</span>
        </>
      )}
    </button>
  )
}

export interface SheetChoice {
  value: string
  label: string
  /** Second line, e.g. the weekday a date lands on. */
  meta?: string
  icon?: React.ReactNode
}

// A row of choices as chips, what a desktop submenu would hold, laid out so a
// thumb can reach every option without a second menu.
export function SheetChips({
  choices,
  value,
  onSelect,
  wrap = false,
}: {
  choices: SheetChoice[]
  value?: string | null
  onSelect: (value: string) => void
  /** Onto a second line rather than scrolling sideways, which a mouse can't do. */
  wrap?: boolean
}) {
  const row = useRef<HTMLDivElement>(null)
  // A row that scrolls sideways opens on the chip that's picked, so a choice
  // past the edge (the fifth project) is never hidden behind the scroll.
  useLayoutEffect(() => {
    const el = row.current
    const picked = el?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!el || !picked || wrap) return
    // How far the chip's right edge (plus the row's 16px padding) runs past the row's.
    const overflow = picked.getBoundingClientRect().right + 16 - el.getBoundingClientRect().right
    if (overflow > 0) el.scrollLeft += overflow
    // Only on opening: scrolling under a thumb that just tapped a chip would jump.
  }, [])
  return (
    <div
      ref={row}
      className={cn(
        'flex gap-2 px-4 py-1.5',
        wrap ? 'flex-wrap' : 'snap-x scroll-px-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
      )}
    >
      {choices.map((c) => (
        <button
          key={c.value}
          type="button"
          onClick={() => onSelect(c.value)}
          aria-pressed={c.value === value}
          className={cn(
            'flex h-11 shrink-0 snap-start items-center gap-2 rounded-full border px-3.5 text-sm font-medium',
            c.value === value
              ? 'border-transparent bg-foreground text-background'
              : 'border-border active:bg-accent',
          )}
        >
          {c.icon}
          <span className="max-w-56 truncate whitespace-nowrap">{c.label}</span>
          {c.meta && (
            <span className={cn('num text-[11px]', c.value === value ? 'opacity-70' : 'text-muted-foreground')}>
              {c.meta}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
