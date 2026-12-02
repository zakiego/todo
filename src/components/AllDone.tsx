import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'

const SHOWN_MS = 2400
// Out on the curve a popup closes on, opacity only: by then it's just getting
// out of the way.
const LEAVING_MS = 150

/**
 * The moment the last thing due today is ticked off. Watches `remaining` and
 * shows a short card when it reaches zero, only when it *falls* to zero, so
 * opening an already-empty Today is just an empty Today.
 */
export function AllDone({ remaining, label = 'All done for today' }: { remaining: number; label?: string }) {
  const [phase, setPhase] = useState<'shown' | 'leaving' | null>(null)
  const previous = useRef(remaining)

  useEffect(() => {
    const fell = previous.current > 0 && remaining === 0
    previous.current = remaining
    // Something's open again (a task unticked), so the card stops claiming
    // otherwise.
    if (remaining > 0) setPhase((p) => (p === 'shown' ? 'leaving' : p))
    if (!fell) return
    haptic('press')
    setPhase('shown')
  }, [remaining])

  // Its own effect, so the count changing while the card is up can't cancel
  // the timer and leave the card there.
  useEffect(() => {
    if (!phase) return
    const timer =
      phase === 'shown'
        ? setTimeout(() => setPhase('leaving'), SHOWN_MS)
        : setTimeout(() => setPhase(null), LEAVING_MS)
    return () => clearTimeout(timer)
  }, [phase])

  // The status region is always there, so a screen reader announces the card
  // when its text arrives (a region mounted with its text often isn't). It
  // lets taps through to the list; only the card takes them, and a tap on it
  // puts it away early.
  return (
    <div role="status" className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center px-8">
      {phase && (
        <div
          className={cn(
            'pointer-events-auto flex flex-col items-center rounded-3xl bg-card/95 px-10 py-9 text-center shadow-lg backdrop-blur',
            phase === 'shown' ? 'animate-pop' : 'pointer-events-none animate-[fade-out_150ms_var(--ease-out-quint)_both]',
          )}
          onClick={() => setPhase('leaving')}
        >
          <span className="animate-check flex size-16 items-center justify-center rounded-full bg-brand text-brand-foreground">
            <Check className="size-8 stroke-[3]" />
          </span>
          <p className="mt-4 text-lg font-bold tracking-tight">{label}</p>
          <p className="mt-1 text-sm text-muted-foreground">Nothing else is due. Enjoy the quiet.</p>
        </div>
      )}
    </div>
  )
}
