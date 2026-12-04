// Where the app lives in the URL. The landing page is the site's front door at
// `/`, and the signed-in app sits under `/app`. Inside the router nothing moved:
// routes, links and `location.pathname` still say `/`, `/focus`, `/settings`,
// and the router's rewrite (src/router.tsx) maps them to and from the address
// bar with `toPublicPath` and `toRouterPath`. Sign-in, the API and OAuth
// discovery stay where they were.
//
// Older links (a bookmark of `/focus`, a home screen icon or a push that opens
// `/?task=…`) get a permanent redirect from the Worker (`legacyRedirect`).

export const APP_BASE = '/app'

// Router paths that aren't part of the app, so they keep their own URL.
const OUTSIDE_APP = ['/welcome', '/login', '/signup', '/consent', '/api', '/.well-known']

const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)

/** The address-bar path for a router path: `/` is `/app`, `/welcome` is `/`. */
export function toPublicPath(pathname: string): string {
  if (pathname === '/welcome') return '/'
  if (OUTSIDE_APP.some((base) => isUnder(pathname, base))) return pathname
  return pathname === '/' ? APP_BASE : `${APP_BASE}${pathname}`
}

/** The router path for an address-bar path: the inverse of `toPublicPath`. */
export function toRouterPath(pathname: string): string {
  if (pathname === '/') return '/welcome'
  if (isUnder(pathname, APP_BASE)) return pathname.slice(APP_BASE.length) || '/'
  return pathname
}

/** An absolute link into the app, e.g. appUrl('https://x.test', '/projects/p1'). */
export function appUrl(origin: string, path: string): string {
  return `${origin.replace(/\/+$/, '')}${toPublicPath(path.startsWith('/') ? path : `/${path}`)}`
}

/** An app path for a push notification or a redirect, query string kept: `/focus` is `/app/focus`. */
export function appPath(path: string): string {
  const [pathname, query] = path.split(/(?=\?)/)
  return `${toPublicPath(pathname || '/')}${query ?? ''}`
}

// The app's top-level screens before it moved under /app.
const LEGACY_SEGMENTS = [
  'all',
  'archived',
  'browse',
  'calendar',
  'completed',
  'focus',
  'inbox',
  'mindmap',
  'notebook',
  'projects',
  'settings',
  'tags',
  'timer',
  'upcoming',
]

// Query parameters the app's home took at `/`: a task to open, and the home
// screen shortcut's new task.
const LEGACY_HOME_PARAMS = ['task', 'new']

/** Where an old URL lives now, or null when it's already right. */
export function legacyRedirect(url: URL): string | null {
  const { pathname, search } = url
  if (pathname === '/welcome' || pathname === '/welcome/') return `/${search}`
  if (pathname === '/' && LEGACY_HOME_PARAMS.some((p) => url.searchParams.has(p))) return `${APP_BASE}${search}`
  const first = pathname.split('/')[1]
  if (first && LEGACY_SEGMENTS.includes(first)) return `${APP_BASE}${pathname}${search}`
  return null
}
