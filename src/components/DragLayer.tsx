import { useEffect, useRef, useSyncExternalStore } from 'react'
import { CornerDownRight } from 'lucide-react'
import { useTaskTree } from '@/hooks/queries'
import { getDrag, getPointer, setOver, subscribeDrag, subscribePointer } from '@/lib/drag'
import type { DragState } from '@/lib/drag'
import { DROP_HINT, resolveDrop } from '@/lib/drop-target'
import { haptic } from '@/lib/haptics'

const EDGE_ZONE = 72 // how close to an edge the pointer starts scrolling the list
const MAX_SCROLL = 12 // px per frame at the very edge

// The card that follows the pointer while a row is being dragged onto another,
// and the hit-testing behind it. Mounted once, next to the toaster, outside the
// shell's transformed surface, so a plain `fixed` position is enough and it
// sits above the sticky header and the tab bar.
export function DragLayer() {
  const drag = useSyncExternalStore(subscribeDrag, getDrag, getDrag)

  // The cursor and the page's text selection are global for the duration.
  useEffect(() => {
    const body = document.body
    if (!drag.task) {
      body.classList.remove('is-dragging')
      body.removeAttribute('data-drop')
      return
    }
    body.classList.add('is-dragging')
    body.setAttribute('data-drop', drag.target ? 'yes' : 'no')
  }, [drag.task, drag.target])

  // Only while something is actually being dragged, so the task tree isn't
  // rebuilt on every list change for a layer that's usually idle.
  if (!drag.task) return null
  return <ActiveDrag drag={drag} />
}

function ActiveDrag({ drag }: { drag: DragState }) {
  const { tree } = useTaskTree()
  const ghost = useRef<HTMLDivElement>(null)
  const dragged = drag.task!
  const origin = drag.origin

  // The ghost's position is written straight onto the node: it changes every
  // frame, and a re-render per frame would cost the list.
  useEffect(() => {
    if (!origin) return
    const place = () => {
      const p = getPointer()
      const el = ghost.current
      if (!el) return
      el.style.transform = `translate3d(${origin.left + p.x - p.startX}px, ${origin.top + p.y - p.startY}px, 0) scale(1.02)`
    }
    place()
    return subscribePointer(place)
  }, [origin])

  // One loop for both jobs: find the row under the pointer, and nudge the page
  // when the pointer sits near an edge (dragging past the fold is common, and
  // the pointer is captured so the browser won't scroll on its own).
  const byId = tree.byId
  useEffect(() => {
    // Both bars are md:hidden, and a display:none element still answers with an
    // all-zero rect, which would put the bottom edge at 0 and scroll the page
    // for the whole drag. Measure only a bar that's actually on screen.
    const topEdge = visibleBox('[data-topbar]')?.bottom ?? 0
    const bottomEdge = visibleBox('[data-tabbar]')?.top ?? window.innerHeight
    let raf = 0
    let lastOverId: string | null | undefined
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const { x, y } = getPointer()
      const row = document.elementFromPoint(x, y)?.closest('[data-task-id]')
      const over = row ? byId.get(row.getAttribute('data-task-id')!) : undefined
      if (over?.id !== lastOverId) {
        lastOverId = over?.id ?? null
        const { target, reason } = resolveDrop(dragged, over, byId)
        // A tick as the drop lands on something that would take it.
        if (target) haptic()
        setOver(target, reason)
      }
      const above = topEdge + EDGE_ZONE - y
      const below = y - (bottomEdge - EDGE_ZONE)
      if (above > 0) window.scrollBy(0, -speed(above))
      else if (below > 0) window.scrollBy(0, speed(below))
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [dragged, byId])

  if (!origin) return null
  const hint = drag.reason ? DROP_HINT[drag.reason] : null
  return (
    <div
      ref={ghost}
      aria-hidden
      style={{ width: origin.width }}
      className="pointer-events-none fixed left-0 top-0 z-50 rounded-lg bg-background px-3 py-2 shadow-lg ring-1 ring-border"
    >
      <p className="line-clamp-1 text-[15px] font-medium leading-snug">{dragged.title}</p>
      {drag.target ? (
        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-brand">
          <CornerDownRight className="size-3 shrink-0" />
          <span className="truncate">Sub-task of {drag.target.title}</span>
        </p>
      ) : (
        hint && <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

// Deeper into the edge zone scrolls faster, up to a dozen pixels a frame.
function speed(depth: number): number {
  return Math.min(MAX_SCROLL, (depth / EDGE_ZONE) * MAX_SCROLL)
}

function visibleBox(selector: string): DOMRect | null {
  const box = document.querySelector(selector)?.getBoundingClientRect()
  return box && box.height > 0 ? box : null
}
