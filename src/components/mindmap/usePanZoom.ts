import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

// The canvas's camera: where the map sits under the window and how big it's
// drawn. The map's origin (its centre idea) starts at the middle of the frame.
// One finger or the mouse drags it about, a second finger pinches it, a
// trackpad's two fingers scroll it and its pinch (a wheel with ctrlKey) zooms
// around the pointer. A press that barely moves is a tap, handed to `onTap`.

export interface View {
  x: number
  y: number
  k: number
}

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2
/** Movement under this (px) is a tap, not a drag. */
const TAP_SLOP = 6

const clampK = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))

export function usePanZoom(
  frame: RefObject<HTMLElement | null>,
  world: RefObject<HTMLElement | null>,
  onTap: (target: EventTarget | null, e: PointerEvent) => void,
) {
  const [view, setViewState] = useState<View>({ x: 0, y: 0, k: 1 })
  // Glides only for a button or a keyboard jump; a finger or a wheel is followed 1:1.
  const [gliding, setGlidingState] = useState(false)
  const glidingRef = useRef(false)
  const setGliding = (on: boolean) => {
    glidingRef.current = on
    setGlidingState(on)
  }
  const current = useRef(view)
  current.current = view
  const tapRef = useRef(onTap)
  tapRef.current = onTap

  const setView = useCallback((next: View, glide = false) => {
    setGliding(glide)
    setViewState({ ...next, k: clampK(next.k) })
  }, [])

  /** Catch a glide where it is on screen, so a finger takes it from there instead of from where it was going. */
  const settle = () => {
    if (!glidingRef.current) return
    const el = world.current
    if (el) {
      const m = new DOMMatrix(getComputedStyle(el).transform)
      if (m.a > 0) {
        current.current = { x: m.e, y: m.f, k: clampK(m.a) }
        setView(current.current)
      }
    }
    setGliding(false)
  }

  /** Zoom by `factor` keeping the point `at` (px from the frame's centre) still. */
  const zoomBy = useCallback(
    (factor: number, at = { x: 0, y: 0 }, glide = false) => {
      const v = current.current
      const k = clampK(v.k * factor)
      const ratio = k / v.k
      setView({ k, x: at.x - (at.x - v.x) * ratio, y: at.y - (at.y - v.y) * ratio }, glide)
    },
    [setView],
  )

  const fromCentre = (e: { clientX: number; clientY: number }) => {
    const rect = frame.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 }
  }

  // Trackpads and wheels. Not passive, so the page itself doesn't scroll or zoom.
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      settle()
      if (e.ctrlKey || e.metaKey) {
        // A mouse wheel's notch can be 100px or more: cap it so one notch can't jump the whole range.
        const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
        zoomBy(Math.exp(-Math.max(-25, Math.min(25, dy)) * 0.01), fromCentre(e))
      } else {
        const v = current.current
        const line = e.deltaMode === 1 ? 16 : 1
        setView({ ...v, x: v.x - e.deltaX * line, y: v.y - e.deltaY * line })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // fromCentre and settle only read refs.
  }, [frame, zoomBy, setView])

  const pointers = useRef(new Map<number, { x: number; y: number }>())
  // What the press began on: with the pointer captured, the release lands on the frame.
  const pressed = useRef<EventTarget | null>(null)
  const gesture = useRef<{
    start: View
    origin: { x: number; y: number }
    moved: boolean
    pinch?: { dist: number; mid: { x: number; y: number } }
  } | null>(null)

  const startGesture = () => {
    const pts = [...pointers.current.values()]
    const start = current.current
    if (pts.length >= 2) {
      const [a, b] = pts
      gesture.current = {
        start,
        origin: a,
        moved: true,
        pinch: { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } },
      }
    } else if (pts.length === 1) {
      gesture.current = { start, origin: pts[0], moved: gesture.current?.moved ?? false }
    } else {
      gesture.current = null
    }
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    settle()
    pointers.current.set(e.pointerId, fromCentre(e))
    e.currentTarget.setPointerCapture?.(e.pointerId)
    if (pointers.current.size === 1) {
      gesture.current = null
      pressed.current = e.target
    }
    startGesture()
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, fromCentre(e))
    const g = gesture.current
    if (!g) return
    const pts = [...pointers.current.values()]
    if (g.pinch && pts.length >= 2) {
      const [a, b] = pts
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const k = clampK(g.start.k * (dist / g.pinch.dist))
      const ratio = k / g.start.k
      setView({
        k,
        x: mid.x - (g.pinch.mid.x - g.start.x) * ratio,
        y: mid.y - (g.pinch.mid.y - g.start.y) * ratio,
      })
      return
    }
    const p = pts[0]
    const dx = p.x - g.origin.x
    const dy = p.y - g.origin.y
    if (!g.moved && Math.hypot(dx, dy) < TAP_SLOP) return
    g.moved = true
    setView({ ...g.start, x: g.start.x + dx, y: g.start.y + dy })
  }

  const onPointerUp = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    if (pointers.current.size === 0) {
      if (g && !g.moved && e.type === 'pointerup') tapRef.current(pressed.current, e.nativeEvent)
      gesture.current = null
    } else {
      // A finger lifted from a pinch: the other carries on as a drag from here.
      startGesture()
    }
  }

  return {
    view,
    gliding,
    setView,
    zoomBy,
    bind: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  }
}
