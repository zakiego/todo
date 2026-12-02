// Whether the desktop sidebar is folded down to its icon rail. Per device, like
// the theme and the interface, and stored the same way: the `todo.sidebar`
// cookie, which the __root init script reads to set the `sidebar-collapsed`
// class before first paint, so the server's render never shows the wide
// sidebar first. The `rail:` CSS variant (app.css) styles the folded sidebar.
export const SIDEBAR_COLLAPSED_CLASS = 'sidebar-collapsed'

const COOKIE = 'todo.sidebar'

/** Whether the sidebar is folded right now: the class the init script set. */
export function isSidebarCollapsed(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains(SIDEBAR_COLLAPSED_CLASS)
}

const listeners = new Set<() => void>()

export function setSidebarCollapsed(collapsed: boolean): void {
  document.cookie = `${COOKIE}=${collapsed ? 'collapsed' : 'open'}; path=/; max-age=31536000; samesite=lax`
  document.documentElement.classList.toggle(SIDEBAR_COLLAPSED_CLASS, collapsed)
  for (const l of listeners) l()
}

export function toggleSidebar(): void {
  setSidebarCollapsed(!isSidebarCollapsed())
}

export function subscribeSidebar(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
