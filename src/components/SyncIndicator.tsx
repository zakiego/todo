import { useEffect, useState, useSyncExternalStore } from 'react'
import { onlineManager, useIsMutating } from '@tanstack/react-query'
import { CloudOff } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

const subscribeOnline = (cb: () => void) => onlineManager.subscribe(cb)
const isOnline = () => onlineManager.isOnline()

// The one place the app admits the server hasn't caught up. Writes are
// optimistic, so the screen has already moved on.
//
// "Saving…" is held back 400ms so a quick save doesn't flash it. Being offline
// shows at once: that's a state, not a delay, and a write made in it waits in
// memory until the connection is back (sendWhenOnline).
export function SyncIndicator({ className }: { className?: string }) {
  const saving = useIsMutating() > 0
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!saving) {
      setShown(false)
      return
    }
    const timer = setTimeout(() => setShown(true), 400)
    return () => clearTimeout(timer)
  }, [saving])

  if (!online) {
    return (
      <Status className={className} icon={<CloudOff className="size-3.5" aria-hidden />}>
        {saving ? 'Offline, will sync' : 'Offline'}
      </Status>
    )
  }
  if (!saving || !shown) return null
  return (
    <Status className={className} icon={<Spinner className="size-3.5" aria-hidden />}>
      Saving…
    </Status>
  )
}

function Status({
  icon,
  children,
  className,
}: {
  icon: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <span
      role="status"
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground animate-fade',
        className,
      )}
    >
      {icon}
      {/* Beside a live session's pill the top bar only has room for the icon,
          and so does the folded sidebar. */}
      <span className="group-has-[[data-focus-pill]]/topbar:sr-only rail:sr-only">{children}</span>
    </span>
  )
}
