import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function JustTheTimeButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label="Just the time"
      title="Just the time"
      className="relative after:absolute after:-inset-1"
      onClick={() => {
        // Browser full screen where there is one (not on an iPhone),
        // asked for inside the tap, which it requires.
        if (document.fullscreenEnabled && !document.fullscreenElement) {
          void document.documentElement.requestFullscreen().catch(() => {})
        }
        onClick()
      }}
    >
      <Maximize2 className="size-4" />
    </Button>
  )
}

// Just the time, over everything: no ring, no task, no bars. For when even the
// timer screen is too much to look at. A tap, Esc, or leaving the browser's
// full screen brings the page back, and so does the countdown ending. It's
// portalled to <body>: the screen's surface carries a view-transition name,
// which makes it a stacking context the bars would otherwise sit on top of.
export function JustTheTime({
  time,
  paused,
  className,
  onLeave,
}: {
  time: string
  paused: boolean
  className?: string
  onLeave: () => void
}) {
  useEffect(() => {
    // The ring's loops are under this, with nothing to see them: app.css pauses them.
    document.body.toggleAttribute('data-just-the-time', true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onLeave()
    }
    const onFullscreen = () => {
      if (!document.fullscreenElement) onLeave()
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onFullscreen)
    return () => {
      document.body.removeAttribute('data-just-the-time')
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('fullscreenchange', onFullscreen)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [onLeave])
  return createPortal(
    <div
      role="dialog"
      aria-modal
      aria-label="Just the time"
      onClick={onLeave}
      className="fixed inset-0 z-50 flex cursor-pointer select-none items-center justify-center bg-background animate-fade"
    >
      <span
        role="timer"
        className={cn(
          'num font-semibold leading-none tracking-tight',
          // Past the hour it's seven characters, not five.
          time.length > 5 ? 'text-[min(17vw,36vh)]' : 'text-[min(26vw,42vh)]',
          paused && 'animate-[focus-dim_2s_ease-in-out_infinite]',
          className,
        )}
      >
        {time}
      </span>
      <span className="focus-hint absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] text-center text-xs text-muted-foreground">
        Tap anywhere to come back
      </span>
    </div>,
    document.body,
  )
}
