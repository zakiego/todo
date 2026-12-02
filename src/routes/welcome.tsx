import { createFileRoute, redirect } from '@tanstack/react-router'

// The router's `/welcome` is `/` in the address bar (src/lib/app-paths.ts). In
// production the site's static landing page (apps/site, merged into the
// Worker's assets by scripts/merge-site.mjs) answers `/` before the app sees it,
// so this only renders under `pnpm dev`, where the site isn't built in.
export const Route = createFileRoute('/welcome')({
  // An app opened from the Home Screen skips the landing page. Icons added
  // before the app moved under /app still open at `/`.
  beforeLoad: () => {
    if (typeof window === 'undefined') return
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
    if (standalone) throw redirect({ to: '/' })
  },
  head: () => ({ meta: [{ title: 'Todo' }] }),
  component: DevLanding,
})

function DevLanding() {
  const { user } = Route.useRouteContext()
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
      <h1 className="text-2xl font-semibold tracking-tight">Todo</h1>
      <p className="text-muted-foreground">
        The landing page and docs are the site in <code>apps/site</code>. Run <code>pnpm --filter @todo/site dev</code> to
        work on them.
      </p>
      <a href={user ? '/app' : '/login'} className="font-medium text-brand underline-offset-4 hover:underline">
        {user ? 'Open the app' : 'Sign in'}
      </a>
    </main>
  )
}
