import type { CSSProperties } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { Pause } from 'lucide-react'
import { FOCUS_TONE } from '@/components/FocusRing'
import { useTimer } from '@/hooks/useTimer'
import { useNow } from '@/lib/clock'
import { formatClock } from '@/lib/focus'
import { timerLeftAt } from '@/lib/timer'
import { cn } from '@/lib/utils'

function useLive() {
  const timer = useTimer()
  const live = timer && timer.status !== 'done' ? timer : null
  const now = useNow(live?.status === 'running')
  return live ? { label: live.label, time: formatClock(timerLeftAt(live, now)), paused: live.status === 'paused' } : null
}

// The same dot the Focus pill has, or a pause mark.
function LiveMark({ paused }: { paused: boolean }) {
  if (paused) return <Pause className="size-3 fill-current" aria-hidden />
  return <span aria-hidden className="live-dot size-1.5 shrink-0 rounded-full bg-(--focus-tone)" />
}

// The phone's way back to a running Timer from anywhere, a tap from its screen
// (where it hides). The bar's collapsed title makes room for it (AppShell).
export function TimerPill() {
  const state = useLive()
  const pathname = useLocation({ select: (l) => l.pathname.replace(/\/+$/, '') || '/' })
  if (!state || pathname === '/timer') return null
  const { label, time, paused } = state
  return (
    <Link
      to="/timer"
      data-focus-pill
      aria-label={`${label || 'Timer'} ${time}${paused ? ', paused' : ''}`}
      style={{ '--focus-tone': FOCUS_TONE.focus } as CSSProperties}
      className={cn(
        'num relative inline-flex h-7 items-center gap-1.5 rounded-full bg-muted px-2.5 text-[13px] font-medium transition-[scale] duration-150 ease-out-quint active:scale-[0.97] after:absolute after:-inset-2',
        paused && 'text-muted-foreground',
      )}
    >
      <LiveMark paused={paused} />
      {time}
    </Link>
  )
}

// The desktop sidebar's Timer item carries the same time at its end.
export function TimerNavTime() {
  const state = useLive()
  if (!state) return null
  const { time, paused } = state
  return (
    <span
      style={{ '--focus-tone': FOCUS_TONE.focus } as CSSProperties}
      className={cn(
        'num ml-auto inline-flex items-center gap-1.5 text-xs rail:absolute rail:right-1 rail:top-1',
        paused ? 'text-muted-foreground' : 'text-foreground',
      )}
    >
      <LiveMark paused={paused} />
      {/* Folded to the rail, the mark alone sits on the icon's corner. */}
      <span className="rail:sr-only">{time}</span>
    </span>
  )
}
