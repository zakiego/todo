// How much the app shows: 'standard', or 'simple', which is one screen: a field
// to add a to-do over one list of checkboxes and titles, with Settings behind
// the account menu to switch back. Per device, like the theme, and stored the
// same way: the `todo.ui` cookie, which the __root init script reads to set the
// `ui-simple` class before first paint, so the server's render never shows the
// sidebar or the tab bar first.
//
// Chrome that's on screen from the first frame hides with the `simple:` CSS
// variant (app.css). What only renders on the client reads `useSimpleInterface`.
export type InterfaceStyle = 'standard' | 'simple'

export const SIMPLE_CLASS = 'ui-simple'

const COOKIE = 'todo.ui'

export function parseInterface(value: string | null | undefined): InterfaceStyle {
  return value === 'simple' ? 'simple' : 'standard'
}

/** What the page shows right now: the class the init script set. */
export function isSimpleInterface(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains(SIMPLE_CLASS)
}

// The screens the Simple interface has: its list and Settings. The `_app`
// route sends anything else home.
export function simpleAllows(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '') || '/'
  return p === '/' || p === '/settings'
}

const listeners = new Set<() => void>()

export function setInterface(style: InterfaceStyle): void {
  document.cookie = `${COOKIE}=${style}; path=/; max-age=31536000; samesite=lax`
  document.documentElement.classList.toggle(SIMPLE_CLASS, style === 'simple')
  for (const l of listeners) l()
}

export function subscribeInterface(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
