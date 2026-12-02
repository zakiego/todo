import type { CSSProperties } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { Pause } from 'lucide-react'
import { FOCUS_TONE } from '@/components/FocusRing'
import { useLiveFocus } from '@/hooks/queries'
import { useNow } from '@/lib/clock'
import { liveClock } from '@/lib/focus'
import type { FocusSession } from '@/lib/types'
import { cn } from '@/lib/utils'

function useLive() {
  const live = useLiveFocus()
  const now = useNow(live?.status === 'running')
  return live ? { live, time: liveClock(live, now), paused: live.status === 'paused' } : null
}

// A dot in the phase's colour, which breathes while the session runs, or a
// pause mark while it doesn't.
function LiveMark({ live, paused }: { live: FocusSession; paused: boolean }) {
  if (paused) return <Pause className="size-3 fill-current" aria-hidden />
  return (
    <span
      aria-hidden
      className={cn('size-1.5 shrink-0 rounded-full bg-(--focus-tone)', live.kind === 'focus' && 'live-dot')}
    />
  )
}

// The phone's way back to a running session from anywhere: "● 12:34" in the
// top bar, a tap from the Focus screen (where it hides, the ring being right
// there). The bar's collapsed title makes room for it (AppShell).
export function FocusPill() {
  const state = useLive()
  const pathname = useLocation({ select: (l) => l.pathname.replace(/\/+$/, '') || '/' })
  if (!state || pathname === '/focus') return null
  const { live, time, paused } = state
  return (
    <Link
      to="/focus"
      data-focus-pill
      aria-label={`${live.kind === 'break' ? 'Break' : 'Focus'} ${time}${paused ? ', paused' : ''}`}
      style={{ '--focus-tone': FOCUS_TONE[live.kind] } as CSSProperties}
      className={cn(
        'num relative inline-flex h-7 items-center gap-1.5 rounded-full bg-muted px-2.5 text-[13px] font-medium transition-[scale] duration-150 ease-out-quint active:scale-[0.97] after:absolute after:-inset-2',
        paused && 'text-muted-foreground',
      )}
    >
      <LiveMark live={live} paused={paused} />
      {time}
    </Link>
  )
}

// The desktop sidebar's Focus item carries the same time at its end.
export function FocusNavTime() {
  const state = useLive()
  if (!state) return null
  const { live, time, paused } = state
  return (
    <span
      style={{ '--focus-tone': FOCUS_TONE[live.kind] } as CSSProperties}
      className={cn(
        'num ml-auto inline-flex items-center gap-1.5 text-xs rail:absolute rail:right-1 rail:top-1',
        paused ? 'text-muted-foreground' : 'text-foreground',
      )}
    >
      <LiveMark live={live} paused={paused} />
      {/* Folded to the rail, the mark alone sits on the icon's corner. */}
      <span className="rail:sr-only">{time}</span>
    </span>
  )
}
