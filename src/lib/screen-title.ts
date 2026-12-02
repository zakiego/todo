// The screen's title, and whether its big heading has scrolled out of sight.
// ScreenHeader publishes both; the phone's top bar shows the title once the
// heading is gone, the way an iOS large title collapses into the nav bar.
interface TitleState {
  title: string
  collapsed: boolean
}

let state: TitleState = { title: '', collapsed: false }
const listeners = new Set<() => void>()

function publish(next: TitleState) {
  if (next.title === state.title && next.collapsed === state.collapsed) return
  state = next
  for (const l of listeners) l()
}

export function setScreenTitle(title: string): void {
  publish({ title, collapsed: false })
}

export function setTitleCollapsed(collapsed: boolean): void {
  publish({ ...state, collapsed })
}

export function clearScreenTitle(title: string): void {
  // Only if another screen hasn't already taken over.
  if (state.title === title) publish({ title: '', collapsed: false })
}

export function subscribeScreenTitle(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getScreenTitle(): TitleState {
  return state
}
