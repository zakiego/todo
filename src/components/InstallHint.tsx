import { useState } from 'react'
import { Share, SquarePlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { needsInstallHint } from '@/lib/standalone'

const DISMISSED_KEY = 'todo:install-hint'

// iOS has no install prompt to fire, so the only way to tell someone about the
// Home Screen is to show them the two taps. Shown once on Today, on an iPhone or
// iPad still in Safari, and gone for good once dismissed (Settings keeps the
// same steps for anyone who wants them back).
export function InstallHint() {
  // A lazy initializer is safe here: the whole authenticated app is client-only
  // (`ssr: false` on the _app route), so this never renders on the server.
  const [hidden, setHidden] = useState(() => {
    if (!needsInstallHint()) return true
    try {
      return window.localStorage.getItem(DISMISSED_KEY) === '1'
    } catch {
      return false
    }
  })
  if (hidden) return null

  const dismiss = () => {
    setHidden(true)
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1')
    } catch {
      // Storage is blocked, so the card comes back next time. Fine.
    }
  }

  return (
    <div className="relative mb-4 rounded-2xl border border-border bg-card p-4">
      <Button
        variant="ghost"
        size="icon"
        className="absolute right-2 top-2 size-8 text-muted-foreground"
        aria-label="Dismiss"
        onClick={dismiss}
      >
        <X className="size-4" />
      </Button>
      <h2 className="pr-8 text-sm font-semibold">Put Todo on your Home Screen</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        It opens instantly, works offline and can send reminders.
      </p>
      <InstallSteps className="mt-3" />
    </div>
  )
}

/** The two taps, shared by the card and the Settings screen. */
export function InstallSteps({ className }: { className?: string }) {
  return (
    <ol className={className}>
      <li className="flex items-center gap-2 text-sm">
        <Share className="size-4 shrink-0 text-muted-foreground" />
        <span>
          Tap <span className="font-medium">Share</span> in Safari
        </span>
      </li>
      <li className="mt-2 flex items-center gap-2 text-sm">
        <SquarePlus className="size-4 shrink-0 text-muted-foreground" />
        <span>
          Choose <span className="font-medium">Add to Home Screen</span>
        </span>
      </li>
    </ol>
  )
}
