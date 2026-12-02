import { useEffect, useRef, useState } from 'react'
import { haptic } from '@/lib/haptics'
import { createVelocityTracker } from '@/lib/velocity'
import { cn } from '@/lib/utils'

export interface SwipeAction {
  key: string
  label: string
  icon: React.ReactNode
  /** Background for this action's panel. */
  className?: string
  /** The action takes the row away (Delete). The row stays open where the
   *  finger left it and folds out from there, instead of sliding back first,
   *  and an Undo brings it back still open. */
  leaves?: boolean
  onSelect: () => void
}

const ACTION_WIDTH = 76
const LOCK_DISTANCE = 10
const COMMIT_FRACTION = 0.35
const FLICK_VELOCITY = 0.5 // px per ms
// A flick counts only after this much travel, so a sideways twitch while
// scrolling never completes a task.
const FLICK_MIN_DISTANCE = 40
const EDGE_GUARD = 20 // iOS Safari's back gesture lives here

// Only one row's actions stay open at a time, the way a phone's mail list works.
let closeOpenRow: (() => void) | null = null

/**
 * Swipe a row sideways: right for the primary action (completing a task), left
 * to reveal the rest. A drag only takes over once it's clearly horizontal
 * (touch-action leaves vertical scrolling and pinching to the browser), and it
 * rubber-bands past the ends rather than stopping dead.
 */
export function SwipeRow({
  onSwipeRight,
  swipeRightIcon,
  swipeRightClassName,
  actions,
  children,
}: {
  onSwipeRight?: () => void
  swipeRightIcon?: React.ReactNode
  swipeRightClassName?: string
  actions?: SwipeAction[]
  children: React.ReactNode
}) {
  const fg = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const drag = useRef({ active: false, axis: '' as '' | 'x' | 'y', startX: 0, startY: 0, base: 0, armed: false })
  const speed = useRef(createVelocityTracker()).current
  const openWidth = (actions?.length ?? 0) * ACTION_WIDTH

  const move = (x: number, animate: boolean) => {
    const el = fg.current
    if (!el) return
    el.style.transition = animate ? 'transform 0.22s var(--ease-out-quint)' : 'none'
    el.style.transform = x === 0 ? '' : `translateX(${x}px)`
  }

  const close = () => {
    setOpen(false)
    move(0, true)
    if (closeOpenRow === stable.current) closeOpenRow = null
  }
  // A stable handle on the current close(), so the one-open-row registry can
  // still compare identities across renders.
  const latest = useRef(close)
  latest.current = close
  const stable = useRef(() => latest.current())

  // Tapping anywhere else puts an open row back.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!fg.current?.contains(e.target as Node)) latest.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  useEffect(
    () => () => {
      if (closeOpenRow === stable.current) closeOpenRow = null
    },
    [],
  )

  const reveal = () => {
    if (closeOpenRow && closeOpenRow !== stable.current) closeOpenRow()
    closeOpenRow = stable.current
    setOpen(true)
    move(-openWidth, true)
  }

  // Past the end, the row keeps moving at a quarter speed so it feels attached
  // to the finger without pretending there's more to see.
  const clamp = (x: number, width: number) => {
    const max = onSwipeRight ? width * COMMIT_FRACTION + 40 : 0
    if (x > max) return max + (x - max) / 4
    if (x < -openWidth) return -openWidth + (x + openWidth) / 4
    return x
  }

  const release = (x: number, velocity: number, width: number) => {
    if (onSwipeRight && (x > width * COMMIT_FRACTION || (x > FLICK_MIN_DISTANCE && velocity > FLICK_VELOCITY))) {
      move(0, true)
      if (open) close()
      onSwipeRight()
      return
    }
    if (openWidth && (x < -openWidth * 0.5 || (x < -FLICK_MIN_DISTANCE && velocity < -FLICK_VELOCITY))) {
      reveal()
      return
    }
    close()
  }

  return (
    <div className="relative overflow-hidden">
      {onSwipeRight && (
        <div
          aria-hidden
          className={cn(
            'absolute inset-y-0 left-0 flex w-1/2 items-center justify-start pl-5 text-background',
            swipeRightClassName ?? 'bg-foreground',
          )}
        >
          {swipeRightIcon}
        </div>
      )}
      {actions && actions.length > 0 && (
        <div className="absolute inset-y-0 right-0 flex">
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              tabIndex={open ? 0 : -1}
              aria-hidden={!open}
              onClick={() => {
                if (!a.leaves) close()
                a.onSelect()
              }}
              className={cn(
                'flex w-[76px] flex-col items-center justify-center gap-1 text-[11px] font-medium text-background active:opacity-70',
                a.className ?? 'bg-muted-foreground',
              )}
            >
              {a.icon}
              {a.label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={fg}
        className="relative touch-pan-y touch-pinch-zoom select-none bg-background [-webkit-touch-callout:none]"
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' || e.clientX < EDGE_GUARD) return
          drag.current = {
            active: true,
            axis: '',
            startX: e.clientX,
            startY: e.clientY,
            base: open ? -openWidth : 0,
            armed: false,
          }
          speed.reset(e.timeStamp, e.clientX)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d.active) return
          const dx = e.clientX - d.startX
          const dy = e.clientY - d.startY
          if (!d.axis) {
            if (Math.abs(dx) < LOCK_DISTANCE && Math.abs(dy) < LOCK_DISTANCE) return
            // A vertical drag is the list scrolling; let go of it entirely.
            if (Math.abs(dy) >= Math.abs(dx)) {
              d.active = false
              return
            }
            d.axis = 'x'
            e.currentTarget.setPointerCapture(e.pointerId)
          }
          const x = clamp(d.base + dx, e.currentTarget.offsetWidth)
          // A tick the moment letting go would do something, so you know the
          // row is past the line without watching it.
          const armed =
            (!!onSwipeRight && x > e.currentTarget.offsetWidth * COMMIT_FRACTION) ||
            (!!openWidth && x < -openWidth * 0.5)
          if (armed !== d.armed) {
            d.armed = armed
            if (armed) haptic()
          }
          move(x, false)
          speed.add(e.timeStamp, e.clientX)
        }}
        onPointerUp={(e) => {
          const d = drag.current
          if (!d.active) return
          d.active = false
          if (d.axis !== 'x') return
          speed.add(e.timeStamp, e.clientX)
          release(
            clamp(d.base + (e.clientX - d.startX), e.currentTarget.offsetWidth),
            speed.velocity(e.timeStamp),
            e.currentTarget.offsetWidth,
          )
        }}
        onPointerCancel={() => {
          const d = drag.current
          if (!d.active) return
          d.active = false
          if (d.axis === 'x') move(open ? -openWidth : 0, true)
        }}
        onClickCapture={(e) => {
          // The tap that closes an open row shouldn't also open the task.
          if (!open) return
          e.preventDefault()
          e.stopPropagation()
          close()
        }}
      >
        {children}
      </div>
    </div>
  )
}
