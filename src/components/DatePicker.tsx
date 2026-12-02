import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { renderElement } from '@ui-sdk/react/primitive'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BottomSheet } from '@/components/BottomSheet'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import {
  addDays,
  formatWeekRange,
  fromISODate,
  monthGrid,
  monthName,
  quickDates,
  startOfWeek,
  todayISO,
  WEEKDAY_HEADERS,
} from '@/lib/date'
import { cn } from '@/lib/utils'

/** When a task is planned: a day, a whole week (its Monday), or neither. Never both. */
export interface DueValue {
  date: string | null
  week: string | null
}

type Mode = 'day' | 'week'

// A date picker in the shape the device wants: a popover next to the trigger on
// desktop, a bottom sheet with 44px day cells on a phone. Same body either way.
export function DatePicker({
  value,
  onChange,
  children,
  open: openProp,
  onOpenChange,
}: {
  value: DueValue
  onChange: (v: DueValue) => void
  /** The trigger. Leave it out and drive the picker with `open` instead. */
  children?: React.ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const desktop = useIsDesktop()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  // The body mounts fresh on each open (a closed sheet or popover drops its
  // content), which puts it back on what's set, in its month. It isn't gated on
  // `open`, so a closing sheet still shows the pick.
  const body = (
    <DateBody
      value={value}
      onPick={(next) => {
        onChange(next)
        setOpen(false)
      }}
    />
  )

  if (!desktop) {
    return (
      <>
        {children && renderElement('button', { onClick: () => setOpen(true) }, children)}
        <BottomSheet open={open} onOpenChange={setOpen} title="Pick a date">
          {body}
        </BottomSheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {children && <PopoverTrigger render={children} />}
      {/* The chips, the toggle and six weeks of days add up, so on a short window
          the popover scrolls rather than running off the top of the screen. */}
      <PopoverContent
        className="max-h-(--available-height) w-[288px] overflow-y-auto p-3"
        align="start"
        aria-label="Pick a date"
      >
        {body}
      </PopoverContent>
    </Popover>
  )
}

function DateBody({ value, onPick }: { value: DueValue; onPick: (v: DueValue) => void }) {
  const today = todayISO()
  const thisWeek = startOfWeek(today)
  const [mode, setMode] = useState<Mode>(value.week ? 'week' : 'day')
  const [view, setView] = useState(() => monthOf(value.date ?? value.week ?? today))
  const cells = monthGrid(view.y, view.m, today)
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  const swipe = useMonthSwipe(shift)
  const grid = useRef<HTMLDivElement>(null)
  // Which way the last arrow or swipe went, for the month coming in. Zero on
  // opening and on a Day | Week switch, which stay still.
  const moved = useRef(0)
  useLayoutEffect(() => {
    const delta = moved.current
    moved.current = 0
    if (delta && grid.current) slideMonthIn(grid.current, delta)
  }, [view])

  function shift(delta: number) {
    moved.current = delta
    setView((v) => {
      const m = v.m + delta
      if (m < 0) return { y: v.y - 1, m: 11 }
      if (m > 11) return { y: v.y + 1, m: 0 }
      return { y: v.y, m }
    })
  }
  const pickDay = (date: string) => onPick({ date, week: null })
  const pickWeek = (week: string) => onPick({ date: null, week })

  return (
    <div className="px-3 pb-3 md:px-0 md:pb-0">
      <div className="flex flex-wrap gap-1.5 pb-3">
        {/* Days first, then whole weeks, with weeks around, "next week" is one. */}
        {quickDates(today).map((d) => (
          <PickerChip key={d.key} label={d.label} meta={d.weekday} onClick={() => pickDay(d.iso)} />
        ))}
        <PickerChip label="This week" onClick={() => pickWeek(thisWeek)} />
        <PickerChip label="Next week" onClick={() => pickWeek(addDays(thisWeek, 7))} />
        {(value.date || value.week) && <PickerChip label="No date" onClick={() => onPick({ date: null, week: null })} />}
      </div>
      {/* Day picks a date; Week turns each row of the grid into one pick. */}
      <SegmentedControl
        aria-label="Plan by"
        className="mb-2"
        value={mode}
        onValueChange={(next) => next && setMode(next as Mode)}
      >
        <SegmentedControlItem value="day">Day</SegmentedControlItem>
        <SegmentedControlItem value="week">Week</SegmentedControlItem>
      </SegmentedControl>
      <div className="flex items-center justify-between pb-2">
        <IconBtn onClick={() => shift(-1)} aria-label="Previous month">
          <ChevronLeft className="size-4" />
        </IconBtn>
        <span className="text-sm font-semibold">
          {monthName(view.m)} {view.y}
        </span>
        <IconBtn onClick={() => shift(1)} aria-label="Next month">
          <ChevronRight className="size-4" />
        </IconBtn>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
        {WEEKDAY_HEADERS.map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      {/* Swipe left or right to change month, like a phone's own calendar. */}
      {mode === 'day' ? (
        <div ref={grid} {...swipe.props} className="mt-1 grid touch-pan-y touch-pinch-zoom grid-cols-7 gap-1">
          {cells.map((c) => (
            <button
              key={c.iso}
              type="button"
              onClick={() => pickDay(c.iso)}
              className={cn(
                'num flex h-11 items-center justify-center rounded-lg text-sm md:size-9',
                !c.inMonth && 'text-muted-foreground/40',
                c.iso === value.date
                  ? 'bg-foreground font-semibold text-background'
                  : 'active:bg-accent md:hover:bg-accent',
                c.isToday && c.iso !== value.date && 'font-semibold text-brand',
              )}
            >
              {c.day}
            </button>
          ))}
        </div>
      ) : (
        <div ref={grid} {...swipe.props} className="mt-1 flex touch-pan-y touch-pinch-zoom flex-col gap-1">
          {weeks.map((row) => {
            const monday = row[0].iso
            const selected = monday === value.week
            return (
              <button
                key={monday}
                type="button"
                onClick={() => pickWeek(monday)}
                aria-label={`Week of ${formatWeekRange(monday)}`}
                aria-pressed={selected}
                className={cn(
                  'grid grid-cols-7 gap-1 rounded-lg',
                  selected ? 'bg-foreground font-semibold text-background' : 'active:bg-accent md:hover:bg-accent',
                )}
              >
                {row.map((c) => (
                  <span
                    key={c.iso}
                    className={cn(
                      'num flex h-11 items-center justify-center text-sm md:h-9',
                      !c.inMonth && (selected ? 'opacity-50' : 'text-muted-foreground/40'),
                      c.isToday && !selected && 'font-semibold text-brand',
                    )}
                  >
                    {c.day}
                  </span>
                ))}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function monthOf(iso: string): { y: number; m: number } {
  const d = fromISODate(iso)
  return { y: d.getFullYear(), m: d.getMonth() }
}

// The next month comes in from the right and the last one from the left, so an
// arrow or a swipe reads as moving along the calendar. 8px from 40% opacity (or
// wherever a running fade is) over 180ms on the app's ease-out-quint: short
// enough that tapping through a few months never waits on it, and inside the
// 12px padding so no scrollbar flashes. Reduce Motion keeps the fade. WAAPI
// rather than a keyframe in app.css: it plays on each change without
// remounting 42 day buttons, and a tap mid-way starts the next one cleanly.
function slideMonthIn(el: HTMLElement, delta: number) {
  const style = getComputedStyle(el)
  // Tapping through months picks the fade up where the last one was, so the
  // grid doesn't flash dim on every tap. The nudge still starts over: each tap
  // brings a different month.
  const running = el.getAnimations()
  const from = running.length ? Math.max(0.4, Number(style.opacity)) : 0.4
  for (const a of running) a.cancel()
  const ease = style.getPropertyValue('--ease-out-quint').trim() || 'cubic-bezier(0.22, 1, 0.36, 1)'
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.animate(
    still
      ? [{ opacity: from }, { opacity: 1 }]
      : [
          { opacity: from, transform: `translateX(${Math.sign(delta) * 8}px)` },
          { opacity: 1, transform: 'none' },
        ],
    { duration: 180, easing: ease },
  )
}

const SWIPE_DISTANCE = 45

// A horizontal drag across the grid moves a month. touch-pan-y on the grid
// leaves vertical scrolling to the browser (and touch-pinch-zoom a pinch), so
// only sideways drags reach here.
function useMonthSwipe(shift: (delta: number) => void) {
  const start = useRef<{ x: number; y: number } | null>(null)
  return {
    props: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse') return
        start.current = { x: e.clientX, y: e.clientY }
      },
      onPointerUp: (e: React.PointerEvent) => {
        const from = start.current
        start.current = null
        if (!from) return
        const dx = e.clientX - from.x
        if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(e.clientY - from.y)) {
          shift(dx < 0 ? 1 : -1)
        }
      },
      onPointerCancel: () => {
        start.current = null
      },
    },
  }
}

/** A one-tap shortcut inside a picker body, with an optional second line of context. */
export function PickerChip({ label, meta, onClick }: { label: string; meta?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs font-medium active:bg-accent md:h-auto md:px-2.5 md:py-1 md:hover:bg-accent"
    >
      {label}
      {meta && <span className="num text-[11px] text-muted-foreground">{meta}</span>}
    </button>
  )
}

function IconBtn({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className="relative flex size-9 items-center justify-center rounded-md text-muted-foreground after:absolute after:-inset-1 active:bg-accent md:size-7 md:hover:bg-accent md:hover:text-foreground"
      {...props}
    >
      {children}
    </button>
  )
}
