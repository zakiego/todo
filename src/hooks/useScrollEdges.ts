import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

export interface ScrollEdges {
  /** Content is hidden above the top edge. */
  top: boolean
  /** Content is hidden below the bottom edge. */
  bottom: boolean
}

// Which edges of a scroll box have content past them, so the box can fade
// only the edges that hide something. Re-checked on scroll, when the box
// resizes, and when its content grows or shrinks (a project group folding).
export function useScrollEdges(ref: RefObject<HTMLElement | null>): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ top: false, bottom: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      // A pixel of slack: fractional scroll positions on zoomed pages never
      // quite reach the end.
      const top = el.scrollTop > 1
      const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1
      setEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    return () => {
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [ref])
  return edges
}
