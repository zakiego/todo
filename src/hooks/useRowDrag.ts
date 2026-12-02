import { useEffect, useMemo, useRef } from 'react'
import { endDrag, getDrag, movePointer, startDrag } from '@/lib/drag'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useTaskActions } from '@/hooks/useTaskActions'
import type { Task } from '@/lib/types'

const DRAG_DISTANCE = 10 // same threshold SwipeRow locks its axis at
const EDGE_GUARD = 20 // iOS Safari's back gesture lives here

// Drag a task row onto another to make it that task's sub-task. Hand-rolled
// pointer events, like every other gesture in the app.
//
// A mouse starts the drag after 10px of movement. A finger can't: the list has
// to stay scrollable, so the drag begins at the press-and-hold mark instead and
// `lift` is what the long-press hook calls there. Either way the pointer is
// captured, the ghost and the hit-testing live in DragLayer, and the drop calls
// `nest`.
//
// There's no keyboard path here, nesting from a keyboard is the editor's
// "Attach existing" picker.
export function useRowDrag(task: Task, { disabled = false }: { disabled?: boolean } = {}) {
  const actions = useTaskActions()
  const desktop = useIsDesktop()
  // The gesture reads the current task on drop, not the one it started with.
  const latest = useRef(task)
  latest.current = task
  const state = useRef({
    el: null as HTMLElement | null,
    pointerId: -1,
    touch: false,
    start: { x: 0, y: 0 },
    last: { x: 0, y: 0 },
    phase: 'idle' as 'idle' | 'armed' | 'dragging',
  })

  const api = useMemo(() => {
    // A touchmove listener the browser can't treat as passive: once the drag is
    // up, nothing else may scroll the page. Changing `touch-action` mid-gesture
    // has no effect, so this is the only thing that stops the pan.
    const blockTouchScroll = (e: TouchEvent) => e.preventDefault()

    const finish = (dropped: boolean) => {
      const s = state.current
      if (s.phase !== 'dragging') {
        s.phase = 'idle'
        return
      }
      s.phase = 'idle'
      document.removeEventListener('touchmove', blockTouchScroll)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', onBlur)
      try {
        s.el?.releasePointerCapture(s.pointerId)
      } catch {
        // Already released, or the row went away underneath us.
      }
      const { task: dragged, target } = getDrag()
      endDrag()
      if (dropped && target && dragged?.id === latest.current.id) actions.nest(latest.current, target)
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') finish(false)
    }
    function onBlur() {
      finish(false)
    }

    const begin = () => {
      const s = state.current
      if (s.phase !== 'armed' || !s.el) return
      s.phase = 'dragging'
      try {
        s.el.setPointerCapture(s.pointerId)
      } catch {
        // Safari refuses on an element that lost its pointer; the drag still
        // works off the window listeners below.
      }
      // A mouse-down that grew into a drag otherwise leaves the title selected.
      window.getSelection()?.removeAllRanges()
      const box = s.el.getBoundingClientRect()
      startDrag(latest.current, { left: box.left, top: box.top, width: box.width }, s.last)
      if (s.touch) document.addEventListener('touchmove', blockTouchScroll, { passive: false })
      window.addEventListener('keydown', onKey)
      window.addEventListener('blur', onBlur)
    }

    return {
      /** The touch entry point: the long press hands the finger over at 450ms. */
      lift: () => {
        if (state.current.phase === 'armed') begin()
      },
      finish,
      props: {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
          if (disabled || !e.isPrimary) return
          if (e.pointerType === 'mouse') {
            if (e.button !== 0) return
          } else {
            // A finger in the wide layout (an iPad) keeps the context menu's
            // own long press and gets no drag; the trackpad still drags.
            if (desktop) return
            // The strip iOS Safari's back gesture lives in.
            if (e.clientX < EDGE_GUARD) return
          }
          // The checkbox, the expand chevron and a link inside the row are their
          // own controls.
          if ((e.target as HTMLElement).closest('button, a, input, textarea, [contenteditable]')) return
          const s = state.current
          // Read currentTarget now: React nulls it once the event is dispatched.
          s.el = e.currentTarget
          s.pointerId = e.pointerId
          s.touch = e.pointerType !== 'mouse'
          s.start = { x: e.clientX, y: e.clientY }
          s.last = s.start
          s.phase = 'armed'
        },
        onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
          const s = state.current
          if (s.phase === 'idle' || e.pointerId !== s.pointerId) return
          s.last = { x: e.clientX, y: e.clientY }
          if (s.phase === 'armed') {
            // Only a mouse promotes itself on distance; a finger waits for lift.
            if (!s.touch && Math.hypot(e.clientX - s.start.x, e.clientY - s.start.y) >= DRAG_DISTANCE) begin()
            return
          }
          // Keep the move away from SwipeRow's handler underneath, or it locks
          // its axis and captures the pointer out from under the drag.
          if (s.touch) e.stopPropagation()
          movePointer(e.clientX, e.clientY)
        },
        onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
          const s = state.current
          if (e.pointerId !== s.pointerId) return
          const dragging = s.phase === 'dragging'
          finish(true)
          // The release fires a click, and under pointer capture it lands on the
          // source row, which would open the editor. Swallow exactly one.
          if (dragging && !s.touch) swallowNextClick()
        },
        onPointerCancel: () => finish(false),
        onLostPointerCapture: () => finish(false),
        onDragStart: (e: React.DragEvent) => {
          // A mousedown on the link favicon or on selected text would otherwise
          // start a native drag, which cancels ours.
          e.preventDefault()
        },
      },
    }
  }, [actions, desktop, disabled])

  // A sync that drops the row mid-drag, or a screen change, ends it.
  useEffect(() => () => api.finish(false), [api])

  return api
}

// One capture-phase click listener that eats the click the drag's release
// produces, removed again on the next tick if none arrives.
function swallowNextClick() {
  const swallow = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    window.removeEventListener('click', swallow, true)
  }
  window.addEventListener('click', swallow, true)
  setTimeout(() => window.removeEventListener('click', swallow, true), 0)
}
