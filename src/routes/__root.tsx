import { useEffect } from 'react'
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  redirect,
} from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'
import { sessionQuery } from '@/hooks/queries'
import type { SessionUser } from '@/server/auth-fns'
import { registerServiceWorker } from '@/lib/service-worker'
import splashScreens from '@/lib/splash-screens.json'
import { SIMPLE_CLASS } from '@/lib/interface'
import { migrateLegacyNames } from '@/lib/legacy-names'
import { SIDEBAR_COLLAPSED_CLASS } from '@/lib/sidebar'
import { THEME_COLOR, THEME_COLOR_ID, followSystemTheme } from '@/lib/theme'
// Copies an OAuth sign-in's query before the router rewrites the address bar.
import '@/lib/oauth-query'
import appCss from '@/styles/app.css?url'
import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url'
import monoLatin from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url'

// Set the theme class before first paint so there's no light/dark flash. Reads
// the `todo.theme` cookie ('light' | 'dark' | 'system'); resolves 'system' via
// the OS preference. It also writes the theme-color meta, so the browser and
// status bar match the page: the router's head() can only hold one tag per
// name, which rules out a media-scoped pair, and a forced theme has to beat the
// OS preference anyway. setTheme keeps that tag in step afterwards. The
// `todo.ui` cookie sets the Simple interface's class the same way (see
// lib/interface.ts), and `todo.sidebar` the folded sidebar's (lib/sidebar.ts).
// First it moves any state still under the app's old name (lib/legacy-names.ts).
// Kept tiny and dependency-free.
const INIT_SCRIPT = `try{(${migrateLegacyNames.toString()})(document,(function(){try{return localStorage}catch(e){return null}})())}catch(e){}
(function(){try{
var m=(document.cookie.match(/(?:^|; )todo\\.theme=([^;]*)/)||[])[1];
var t=m?decodeURIComponent(m):'system';
var dark=t==='dark'||(t!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);
var r=document.documentElement;
r.classList.toggle('dark',dark);
r.classList.toggle('${SIMPLE_CLASS}',/(?:^|; )todo\\.ui=simple(?:;|$)/.test(document.cookie));
r.classList.toggle('${SIDEBAR_COLLAPSED_CLASS}',/(?:^|; )todo\\.sidebar=collapsed(?:;|$)/.test(document.cookie));
r.style.colorScheme=dark?'dark':'light';
var e=document.createElement('meta');e.id='${THEME_COLOR_ID}';e.name='theme-color';
e.content=dark?'${THEME_COLOR.dark}':'${THEME_COLOR.light}';document.head.prepend(e);
}catch(e){}})();`

// The launch frame of a Home Screen app, which iOS only takes from these tags, on
// an exact match of the phone's size. Portrait only, and in the phone's theme:
// nothing has run yet to read the app's own. scripts/gen-splash.mjs draws them.
const SPLASH_LINKS = splashScreens.flatMap(({ width, height, ratio }) =>
  (['light', 'dark'] as const).map((theme) => ({
    rel: 'apple-touch-startup-image',
    href: `/splash/${width}x${height}-${ratio}x-${theme}.png`,
    media:
      `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) ` +
      `and (orientation: portrait) and (prefers-color-scheme: ${theme})`,
  })),
)

function isPublicPath(p: string) {
  return (
    p === '/welcome' ||
    p === '/login' ||
    p === '/signup' ||
    p.startsWith('/api/auth') ||
    p.startsWith('/api/mcp') ||
    p.startsWith('/api/v1/') || // REST, bearer-token auth (e.g. the changes feed)
    p.startsWith('/api/dev-login') || // dev-only one-step login (route 404s in prod)
    p.startsWith('/.well-known')
  )
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      {
        name: 'viewport',
        // resizes-content: Android Chrome shrinks the page for the keyboard
        // instead of sliding it over the bottom (iOS is handled by
        // KeyboardInset).
        content: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
      },
      { title: 'Todo, a calm place for your tasks' },
      { name: 'description', content: 'A calm to-do list that reads tasks the way you type them and keeps your day in order.' },
      // Installed to the home screen: full screen, with the status bar over the
      // page (AppShell pads the top bar by the safe-area inset).
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
      { name: 'apple-mobile-web-app-title', content: 'Todo' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      // The body font, ahead of the stylesheet that asks for it. The mono one
      // is on the first screen too (the dates in .num), and without this it
      // lands late enough to swap the numerals in front of you.
      { rel: 'preload', href: interLatin, as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
      { rel: 'preload', href: monoLatin, as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ...SPLASH_LINKS,
    ],
  }),
  // Runs on every navigation and preload, so it reads the cached session instead
  // of calling the server each time (see sessionQuery).
  beforeLoad: async ({ context, location }): Promise<{ user: SessionUser | null }> => {
    const user = await context.queryClient.ensureQueryData({ ...sessionQuery, revalidateIfStale: true })
    const p = location.pathname
    if (!user) {
      // The landing page is public; anything in the app asks to sign in.
      if (!isPublicPath(p)) throw redirect({ to: '/login' })
      return { user: null }
    }
    if (p === '/login' || p === '/signup') throw redirect({ to: '/' })
    return { user }
  },
  shellComponent: RootDocument,
  component: () => <Outlet />,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  // React Grab: dev-only click-to-inspect overlay. Loaded on the client and
  // never in production (guarded by import.meta.env.DEV, so it's tree-shaken out).
  useEffect(() => {
    if (import.meta.env.DEV) {
      void import('react-grab')
    }
    registerServiceWorker()
    return followSystemTheme()
  }, [])

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
