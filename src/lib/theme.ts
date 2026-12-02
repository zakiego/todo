// Theme preference: 'light' | 'dark' | 'system', stored in the `todo.theme`
// cookie so the __root init script can apply it before first paint (no flash).
export type Theme = 'light' | 'dark' | 'system'

const COOKIE = 'todo.theme'

// The browser/status bar color per theme, the page background, in hex, since
// theme-color takes no oklch. Mirrors --background in app.css.
export const THEME_COLOR = { light: '#fdfbf7', dark: '#0d0c0a' } as const

// The theme-color meta the init script writes before first paint; this keeps it
// in step when the theme changes.
export const THEME_COLOR_ID = 'todo-theme-color'

export function getStoredTheme(): Theme {
  if (typeof document === 'undefined') return 'system'
  const m = document.cookie.match(/(?:^|; )todo\.theme=([^;]*)/)
  const v = m ? decodeURIComponent(m[1]) : 'system'
  return v === 'light' || v === 'dark' ? v : 'system'
}

export function resolveTheme(t: Theme): 'light' | 'dark' {
  if (t !== 'system') return t
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyTheme(t: Theme): void {
  const dark = resolveTheme(t) === 'dark'
  const r = document.documentElement
  r.classList.toggle('dark', dark)
  r.style.colorScheme = dark ? 'dark' : 'light'
  applyThemeColor(dark)
}

function applyThemeColor(dark: boolean): void {
  const existing = document.getElementById(THEME_COLOR_ID) as HTMLMetaElement | null
  const meta = existing ?? document.createElement('meta')
  meta.id = THEME_COLOR_ID
  meta.name = 'theme-color'
  meta.content = dark ? THEME_COLOR.dark : THEME_COLOR.light
  // insertBefore, not prepend: the Workers types in scope here redefine
  // Element.prepend for HTMLRewriter.
  if (!existing) document.head.insertBefore(meta, document.head.firstChild)
}

// On 'system' the page follows the OS as it flips, not just at the next load.
export function followSystemTheme(): () => void {
  const list = window.matchMedia('(prefers-color-scheme: dark)')
  const onChange = () => {
    if (getStoredTheme() === 'system') applyTheme('system')
  }
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

export function setTheme(t: Theme): void {
  document.cookie = `${COOKIE}=${t}; path=/; max-age=31536000; samesite=lax`
  applyTheme(t)
}
