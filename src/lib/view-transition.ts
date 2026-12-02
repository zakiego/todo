// Which way a screen change should slide, and when it shouldn't slide at all.
// Read by the router's defaultViewTransition (src/router.tsx); the keyframes for
// each type live in src/styles/app.css.
import { DESKTOP_QUERY } from '@/lib/constants'
import { bottomTabFor } from '@/lib/nav'

// One transition is skipped when the change has already been animated by hand:
// the edge-swipe-back gesture drags the surface across itself, and a slide on
// top of that would be a second animation of the same move.
let skipping = false

export function skipNextTransition(): void {
  skipping = true
}

function takeSkip(): boolean {
  const skip = skipping
  skipping = false
  return skip
}

// A tab's own screen is the bottom of the stack; everything a tab opens, plus
// Settings, is one level in. That's all the depth the app has, which is enough
// to tell a drill-in from a step back.
export function screenDepth(pathname: string): number {
  const p = pathname.replace(/\/+$/, '') || '/'
  return bottomTabFor(p)?.to === p ? 0 : 1
}

// Chrome and Safari both have startViewTransition; only the newer ones have
// transition *types*. Without them every navigation would cross-fade the whole
// document, desktop included, so there the feature stays off.
export function supportsTransitionTypes(): boolean {
  if (typeof window === 'undefined' || typeof window.CSS?.supports !== 'function') return false
  return window.CSS.supports('selector(:active-view-transition-type(a))')
}

interface Change {
  fromLocation?: { pathname: string; state?: { __TSR_index?: number } }
  toLocation: { pathname: string; state?: { __TSR_index?: number } }
  pathChanged: boolean
}

// Deeper is a push. Shallower is a pop only when it's a real way back: the
// history going back (the up link, the browser's back), or the tab this screen
// sits under (iOS's pop to the root). A tap on another tab from deep inside
// Browse is a switch, and a switch happens at once.
export function stackMove(fromPath: string, toPath: string, wentBack: boolean): 'push' | 'pop' | null {
  const from = screenDepth(fromPath)
  const to = screenDepth(toPath)
  // A step back that lands deeper (Inbox, a tab tap to Today, then back) isn't
  // a drill-in, so it doesn't slide in like one.
  if (to > from) return wentBack ? null : 'push'
  if (to < from) {
    const toTab = toPath.replace(/\/+$/, '') || '/'
    if (wentBack || bottomTabFor(fromPath)?.to === toTab) return 'pop'
  }
  return null
}

/** `['push']` going deeper, `['pop']` coming back, `false` for no transition. */
export function screenTransitionTypes({ fromLocation, toLocation, pathChanged }: Change): string[] | false {
  const skip = takeSkip()
  if (skip || !pathChanged || !fromLocation) return false
  // Desktop keeps its instant swap: there's no back gesture and no stack to
  // read, so a slide would only be decoration.
  if (window.matchMedia(DESKTOP_QUERY).matches) return false
  // The slide is the app's biggest move. CSS can't reach its snapshots.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  // TanStack Router numbers each history entry, so a lower one is a step back.
  const fromIndex = fromLocation.state?.__TSR_index
  const toIndex = toLocation.state?.__TSR_index
  const wentBack = fromIndex !== undefined && toIndex !== undefined && toIndex < fromIndex
  const move = stackMove(fromLocation.pathname, toLocation.pathname, wentBack)
  return move ? [move] : false
}
