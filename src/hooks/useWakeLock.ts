import { useEffect } from 'react'

// Keep the screen awake while `active`, so a phone propped up next to you keeps
// showing the timer. The browser drops the lock whenever the page is hidden, so
// it's asked for again each time the page comes back. Browsers without the
// Wake Lock API just let the screen sleep.
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let done = false
    const acquire = async () => {
      if (lock || document.visibilityState !== 'visible') return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (done) {
          void next.release()
          return
        }
        lock = next
        next.addEventListener('release', () => {
          if (lock === next) lock = null
        })
      } catch {
        // Refused (low battery, say): the screen sleeps as usual.
      }
    }
    void acquire()
    const onVisible = () => void acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      done = true
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release()
    }
  }, [active])
}
