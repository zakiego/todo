import { useEffect, useMemo } from 'react'
import { useTasks } from '@/hooks/queries'
import { useToday } from '@/hooks/useToday'
import { dueByToday } from '@/lib/screen-filters'

// The number on the home-screen icon: what's due today, overdue included. The
// tasks Today lists for the week as a whole aren't due yet, so they don't add to
// it. Supported in installed apps on Android, macOS and
// Windows; iOS only updates it from a push, so there it follows a reminder
// rather than every tick.
export function useAppBadge(): void {
  const { tasks } = useTasks()
  const today = useToday()
  const count = useMemo(
    () => tasks.filter((t) => !t.completed && dueByToday(t, today)).length,
    [tasks, today],
  )

  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>
      clearAppBadge?: () => Promise<void>
    }
    if (!nav.setAppBadge) return
    const done = count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge?.()
    void done?.catch(() => {})
  }, [count])
}
