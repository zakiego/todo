import { Check, X } from 'lucide-react'
import { cn } from '@/lib/utils'

// The signature circular checkbox. Unchecked: a thin ring (optionally tinted by
// priority). Checked: fills with the ink color and the checkmark scales in. Cancelled
// is its own closed-but-not-done look (a muted fill with an ✕) so an abandoned
// task never reads as an accomplishment; clicking it reopens the task.
//
// A task in progress stays a ring (it isn't done) and grows a still gold dot.
// The motion lives on the row's border (.live-border in app.css), so the dot
// is the marker that's left in dense lists and with Reduce Motion on.
//
// The circle is 22px but the tap target is 44px (the after: overlay), so a near
// miss on a phone ticks the task instead of opening its row. Dense lists pass a
// smaller `after:size-*` so neighbouring targets don't overlap.
export function TaskCheckbox({
  checked,
  cancelled = false,
  inProgress = false,
  onCheckedChange,
  tint,
  dotClassName,
  className,
  label = 'Toggle complete',
}: {
  checked: boolean
  cancelled?: boolean
  inProgress?: boolean
  onCheckedChange: (next: boolean) => void
  tint?: string | null
  /** Size override for the in-progress dot in a dense list. */
  dotClassName?: string
  className?: string
  label?: string
}) {
  const working = inProgress && !checked && !cancelled
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={cancelled ? 'Reopen cancelled task' : working ? `${label} (in progress)` : label}
      onClick={(e) => {
        e.stopPropagation()
        onCheckedChange(!checked)
      }}
      className={cn(
        'relative flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 transition-[background-color,border-color,scale] duration-150 ease-out-quint active:scale-90',
        'after:absolute after:top-1/2 after:left-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        cancelled
          ? 'border-transparent bg-muted-foreground/40'
          : checked
            ? 'border-transparent bg-foreground'
            : working
              ? 'border-in-progress'
              : 'border-muted-foreground/35 hover:border-foreground/70',
        className,
      )}
      style={!checked && !cancelled && !working && tint ? { borderColor: tint } : undefined}
    >
      {/* Scales away the instant it's ticked, so the checkmark takes over. */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-0 m-auto size-2.5 rounded-full bg-in-progress transition-[scale,opacity] duration-200 ease-out-quint',
          working ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
          dotClassName,
        )}
      />
      {cancelled ? (
        <X className="size-3 stroke-[3.5] text-background" />
      ) : (
        <Check
          className={cn(
            'size-3 stroke-[3.5] text-background transition-[scale,opacity] duration-200 ease-out-quint',
            checked ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
          )}
        />
      )}
    </button>
  )
}
