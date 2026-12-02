import { useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BottomSheet } from '@/components/BottomSheet'
import { Button } from '@/components/ui/button'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { PickerChip } from './DatePicker'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { formatTime, parseTime, QUICK_TIMES, toTime24 } from '@/lib/date'
import { cn } from '@/lib/utils'

type Period = 'AM' | 'PM'

/** 12 on top like a clock face, then 1 through 11. */
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]

// A time picker built out of the same parts as the date picker: a popover on
// desktop, a bottom sheet on a phone. It replaces `<input type="time">`, whose
// spin wheel can't be styled, can't be cleared, and looks nothing like the rest
// of the app.
export function TimePicker({
  value,
  onChange,
  children,
  open: openProp,
  onOpenChange,
}: {
  /** "HH:MM" in 24-hour time, or null for no time. */
  value: string | null
  onChange: (v: string | null) => void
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
  // content), which puts its draft back on what's set. It isn't gated on
  // `open`, so a closing sheet still shows the pick.
  const body = <TimeBody value={value} onChange={onChange} onDone={() => setOpen(false)} />

  if (!desktop) {
    return (
      <>
        {children && renderElement('button', { onClick: () => setOpen(true) }, children)}
        <BottomSheet open={open} onOpenChange={setOpen} title="Pick a time">
          {body}
        </BottomSheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {children && <PopoverTrigger render={children} />}
      {/* Three grids stack up tall, so on a short window the popover scrolls
          rather than running off the top of the screen. */}
      <PopoverContent
        className="max-h-(--available-height) w-[288px] overflow-y-auto p-3"
        align="start"
        aria-label="Pick a time"
      >
        {body}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Hour, minute and half of the day are three separate taps, so the body keeps a
 * draft and reports every change up as it goes, the chip behind the picker
 * stays in step, and Done is only ever a dismissal. The minute and the half of
 * the day can be set before an hour is; nothing leaves here until one is.
 */
function TimeBody({
  value,
  onChange,
  onDone,
}: {
  value: string | null
  onChange: (v: string | null) => void
  onDone: () => void
}) {
  const [draft, setDraft] = useState(() => draftOf(value))

  const commit = (next: typeof draft) => {
    setDraft(next)
    onChange(next.hour === null ? null : toTime24(next.hour, next.minute, next.period))
  }
  const pick = (time: string) => {
    commit(draftOf(time))
    onDone()
  }
  const clear = () => {
    commit({ hour: null, minute: 0, period: draft.period })
    onDone()
  }

  return (
    <div className="px-3 pb-3 md:px-0 md:pb-0">
      <div className="flex flex-wrap gap-1.5 pb-3">
        {QUICK_TIMES.map((t) => (
          <PickerChip key={t.key} label={t.label} meta={formatTime(t.time)!} onClick={() => pick(t.time)} />
        ))}
        {value && <PickerChip label="No time" onClick={clear} />}
      </div>

      <SegmentedControl
        aria-label="Half of the day"
        className="mb-3"
        value={draft.period}
        onValueChange={(period) => period && commit({ ...draft, period: period as Period })}
      >
        <SegmentedControlItem value="AM">AM</SegmentedControlItem>
        <SegmentedControlItem value="PM">PM</SegmentedControlItem>
      </SegmentedControl>

      <Label>Hour</Label>
      <div className="grid grid-cols-6 gap-1">
        {HOURS.map((h) => (
          <Cell key={h} selected={h === draft.hour} onClick={() => commit({ ...draft, hour: h })}>
            {h}
          </Cell>
        ))}
      </div>

      <Label className="pt-3">Minute</Label>
      <div className="grid grid-cols-6 gap-1">
        {MINUTES.map((m) => (
          <Cell key={m} selected={m === draft.minute} onClick={() => commit({ ...draft, minute: m })}>
            :{String(m).padStart(2, '0')}
          </Cell>
        ))}
      </div>

      {/* Every tap already commits, so Done only dismisses. The desktop popover
          closes on a click outside, so it only needs one on a phone. */}
      <Button onClick={onDone} className="mt-3 h-11 w-full rounded-full md:hidden">
        Done
      </Button>
    </div>
  )
}

interface Draft {
  /** 1–12 on the dial, or null while no time is set. */
  hour: number | null
  minute: number
  period: Period
}

/**
 * The dial reading for a time. With none set, the dial starts empty on the half
 * of the day the user is in. A minute off the five-minute grid ("9:41", from a
 * typed "at 9.41") is kept as it is, no cell lights up, and it only changes if
 * the user taps one.
 */
function draftOf(time: string | null): Draft {
  const parsed = parseTime(time)
  if (!parsed) return { hour: null, minute: 0, period: new Date().getHours() < 12 ? 'AM' : 'PM' }
  return {
    hour: parsed.hour % 12 === 0 ? 12 : parsed.hour % 12,
    minute: parsed.minute,
    period: parsed.hour < 12 ? 'AM' : 'PM',
  }
}

function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn('pb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground', className)}>
      {children}
    </p>
  )
}

function Cell({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'num flex h-11 items-center justify-center rounded-lg text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-9',
        selected ? 'bg-foreground font-semibold text-background' : 'active:bg-accent md:hover:bg-accent',
      )}
    >
      {children}
    </button>
  )
}
