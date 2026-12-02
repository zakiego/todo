import { useMemo, useRef } from 'react'
import { haptic } from '@/lib/haptics'

// A press-and-hold on a phone, for the sheet that stands in for a right-click
// menu. iOS opens its own menus at about 450ms, and that shorter press is what
// a phone feels like.
//
// Spread `props` onto the element (or merge them into it with renderElement). It cancels on a move
// or a scroll, swallows the click that the finger's release would otherwise
// send to the row underneath, and stops Android's native long-press menu.
//
// With `onLift`, the press hands the finger over instead of acting on it: the
// caller (a drag) takes the gesture at the 450ms mark, and `onLongPress` only
// runs if the finger comes up again without moving. Without it the hook behaves
// exactly as before.
export function useLongPress(
  onLongPress: () => void,
  { delay = 450, tolerance = 10, onLift }: { delay?: number; tolerance?: number; onLift?: () => void } = {},
) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef({ x: 0, y: 0 })
  const fired = useRef(false)
  const lifted = useRef(false)
  const moved = useRef(false)

  return useMemo(() => {
    const cancel = () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    }
    return {
      props: {
        onPointerDown: (e: React.PointerEvent) => {
          if (e.pointerType === 'mouse') return
          cancel()
          fired.current = false
          start.current = { x: e.clientX, y: e.clientY }
          timer.current = setTimeout(() => {
            timer.current = null
            fired.current = true
            // The tick that says the press landed, before the sheet appears.
            haptic('press')
            if (onLift) {
              lifted.current = true
              moved.current = false
              onLift()
            } else {
              onLongPress()
            }
          }, delay)
        },
        onPointerMove: (e: React.PointerEvent) => {
          const { x, y } = start.current
          const far = Math.hypot(e.clientX - x, e.clientY - y) >= tolerance
          // >= so the press always gives up no later than SwipeRow's axis lock
          // (max(|dx|,|dy|) >= 10, and hypot is never smaller than that max).
          if (timer.current) {
            if (far) cancel()
            return
          }
          // Past the lift, any real movement means this is a drag, not a press
          // waiting to open the sheet.
          if (lifted.current && far) moved.current = true
        },
        onPointerUp: () => {
          cancel()
          if (!lifted.current) return
          lifted.current = false
          if (!moved.current) onLongPress()
        },
        onPointerCancel: () => {
          cancel()
          lifted.current = false
        },
        onClickCapture: (e: React.MouseEvent) => {
          if (!fired.current) return
          fired.current = false
          e.preventDefault()
          e.stopPropagation()
        },
        onContextMenu: (e: React.MouseEvent) => {
          // Android raises its own menu on a long press; ours is already up.
          if (fired.current) e.preventDefault()
        },
      },
    }
  }, [onLongPress, delay, tolerance, onLift])
}
