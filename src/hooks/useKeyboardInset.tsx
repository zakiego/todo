import { useLayoutEffect, useRef } from 'react'

// iOS Safari doesn't resize the page for the on-screen keyboard: it slides over
// the bottom of the layout viewport, and anything pinned to bottom: 0 (a bottom
// sheet's footer, its Create button) ends up underneath it. The visual viewport
// does shrink, so this mirrors it into two CSS variables:
//
//   --kb   how far the visible area's bottom sits above the layout viewport's
//          (the keyboard's height, or 0)
//   --vvh  the visible height
//
// A bottom sheet sits at bottom: var(--kb) and caps its height by --vvh; a dialog
// centres on it. Android Chrome resizes the page itself
// (interactive-widget=resizes-content in the viewport meta), so there --kb stays 0.
//
// They're written on the open sheet or dialog and on the toaster, not on <html>:
// a change to a variable on the root restyles the whole document, every row of a
// long list included. Several can be open at once (one over another), so the
// listeners stay until the last one closes.
const hosts = new Set<HTMLElement>()
let stop: (() => void) | null = null
let kb = '0px'
let vvh = ''

// sonner's outer element, there from the start: its list of toasts inherits from
// it, including one that appears with the keyboard already up.
const toaster = () => document.querySelector<HTMLElement>('section[aria-label^="Notifications"]')

function write(el: HTMLElement | null) {
  el?.style.setProperty('--kb', kb)
  el?.style.setProperty('--vvh', vvh)
}

function start(vv: VisualViewport): () => void {
  let frame = 0
  const measure = () => {
    frame = 0
    const nextKb = `${Math.round(Math.max(0, window.innerHeight - vv.height - vv.offsetTop))}px`
    const nextVvh = `${Math.round(vv.height)}px`
    if (nextKb === kb && nextVvh === vvh) return
    kb = nextKb
    vvh = nextVvh
    for (const host of hosts) write(host)
    write(toaster())
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  measure()
  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  return () => {
    cancelAnimationFrame(frame)
    vv.removeEventListener('resize', schedule)
    vv.removeEventListener('scroll', schedule)
    const el = toaster()
    el?.style.removeProperty('--kb')
    el?.style.removeProperty('--vvh')
    kb = '0px'
    vvh = ''
  }
}

function watch(host: HTMLElement): () => void {
  const vv = window.visualViewport
  if (!vv) return () => {}
  if (!hosts.size) stop = start(vv)
  hosts.add(host)
  write(host)
  return () => {
    hosts.delete(host)
    if (!hosts.size) {
      stop?.()
      stop = null
    }
  }
}

// Goes inside a sheet or dialog's content, which only mounts while it's open, and
// writes the variables on that. Before paint, so the first frame is already right.
export function KeyboardInset() {
  const marker = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const host = marker.current?.parentElement
    return host ? watch(host) : undefined
  }, [])
  return <span ref={marker} hidden />
}
