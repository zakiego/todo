import { useEffect } from 'react'
import { haptic } from '@/lib/haptics'
import { createVelocityTracker } from '@/lib/velocity'
import { skipNextTransition } from '@/lib/view-transition'

const EDGE = 20
const COMMIT_FRACTION = 0.3
const FLICK_VELOCITY = 0.5
// A flick counts only after this much travel.
const FLICK_MIN_DISTANCE = 40

/**
 * Swipe in from the left edge to go back, but only in a home-screen app, where
 * iOS gives a standalone window no back gesture of its own and there's no
 * browser chrome to fall back on. In a browser tab the system gesture already
 * does this, and taking it over would fight it.
 *
 * `surface` is the element that follows the finger; `canGoBack` gates the whole
 * thing so a tab's own screen doesn't slide anywhere.
 */
export function useEdgeSwipeBack({
  surface,
  canGoBack,
  onBack,
}: {
  surface: React.RefObject<HTMLElement | null>
  canGoBack: boolean
  onBack: () => void
}): void {
  useEffect(() => {
    if (!canGoBack) return
    if (typeof window === 'undefined') return
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true
    if (!standalone) return

    let startX = 0
    let startY = 0
    const speed = createVelocityTracker()
    let tracking = false
    let locked = false
    let armed = false

    const move = (x: number, animate: boolean) => {
      const el = surface.current
      if (!el) return
      el.style.transition = animate ? 'transform 0.22s var(--ease-out-quint)' : 'none'
      el.style.transform = x ? `translateX(${x}px)` : ''
    }

    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t || t.clientX > EDGE) return
      tracking = true
      locked = false
      armed = false
      startX = t.clientX
      startY = t.clientY
      speed.reset(e.timeStamp, t.clientX)
    }
    const onMove = (e: TouchEvent) => {
      if (!tracking) return
      const t = e.touches[0]
      if (!t) return
      const dx = t.clientX - startX
      const dy = t.clientY - startY
      if (!locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
        if (Math.abs(dy) >= Math.abs(dx)) {
          tracking = false
          return
        }
        locked = true
      }
      // A tick when letting go would go back.
      const past = dx > window.innerWidth * COMMIT_FRACTION
      if (past !== armed) {
        armed = past
        if (past) haptic()
      }
      move(Math.max(0, dx), false)
      speed.add(e.timeStamp, t.clientX)
    }
    const onEnd = (e: TouchEvent) => {
      if (!tracking) return
      tracking = false
      if (!locked) return
      const end = e.changedTouches[0]
      if (!end) return
      const dx = end.clientX - startX
      speed.add(e.timeStamp, end.clientX)
      const velocity = speed.velocity(e.timeStamp)
      if (dx > window.innerWidth * COMMIT_FRACTION || (dx > FLICK_MIN_DISTANCE && velocity > FLICK_VELOCITY)) {
        move(0, true)
        // The finger already dragged the screen across; the router's own pop
        // slide on top of that would animate the same move twice.
        skipNextTransition()
        onBack()
      } else {
        move(0, true)
      }
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', onEnd)
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
      move(0, false)
    }
  }, [surface, canGoBack, onBack])
}
