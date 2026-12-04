import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { Spinner } from '@/components/ui/spinner'
import { sessionQuery } from '@/hooks/queries'
import { signIn, signUp } from '@/lib/auth-client'
import { signedOAuthQuery } from '@/lib/oauth-query'
import { cn } from '@/lib/utils'
import { getSignupEnabled } from '@/server/auth-fns'

type Mode = 'signin' | 'signup'

export const Route = createFileRoute('/login')({
  // ?mode=signup opens on the sign-up form, for the landing page's link.
  validateSearch: (search: Record<string, unknown>): { mode?: Mode } =>
    search.mode === 'signup' ? { mode: 'signup' } : {},
  loader: () => getSignupEnabled(),
  component: AuthScreen,
})

function AuthScreen() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const signupOpen = Route.useLoaderData()
  const search = Route.useSearch()
  const [mode, setMode] = useState<Mode>(signupOpen && search.mode === 'signup' ? 'signup' : 'signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      // An MCP client's authorize request sent you here: the sign-in carries
      // it on (src/lib/oauth-query.ts).
      const oauthQuery = signedOAuthQuery('/login')
      const oauth = oauthQuery ? { oauth_query: oauthQuery } : {}
      const res =
        mode === 'signin'
          ? await signIn.email({ email, password, ...oauth })
          : await signUp.email({ email, password, name: name || email.split('@')[0], ...oauth })
      if (res.error) {
        setError(res.error.message ?? 'Something went wrong. Please try again.')
        return
      }
      // With an authorize request, Better Auth answers with the flow's next
      // step (/consent, or the client's callback) instead of the app.
      const next = oauthRedirect(res.data)
      if (next) {
        window.location.href = next
        return
      }
      // The cache still holds the signed-out null (SSR'd with this page), which
      // would send the root beforeLoad straight back here. Drop it so it refetches.
      queryClient.removeQueries({ queryKey: sessionQuery.queryKey })
      await router.invalidate()
      await router.navigate({ to: '/' })
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-dvh grid lg:grid-cols-2">
      {/* Brand panel (desktop) */}
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-primary p-12 text-primary-foreground">
        <Brand tone="onDark" />
        <div className="space-y-6">
          <h1 className="max-w-md text-5xl font-extrabold leading-[1.05] tracking-tight text-balance">
            A calm place for everything on your mind
          </h1>
          <p className="max-w-sm text-lg text-primary-foreground/70">
            Write tasks the way you’d say them and let the assistant handle the busywork.
          </p>
        </div>
        <a href="/" className="text-sm text-primary-foreground/60 underline-offset-4 hover:underline">
          See what Todo does
        </a>
      </aside>

      {/* Form panel */}
      <main className="flex flex-col items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm animate-rise">
          <div className="lg:hidden mb-10">
            <Brand />
          </div>

          <h2 className="text-2xl font-bold tracking-tight">
            {mode === 'signin' ? 'Welcome back' : 'Create your account'}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === 'signin'
              ? 'Sign in to pick up where you left off.'
              : 'Start organizing your day in seconds.'}
          </p>

          <form onSubmit={onSubmit} className="mt-8 space-y-4">
            {mode === 'signup' && (
              <Field label="Name">
                <input
                  className={inputCls}
                  type="text"
                  autoComplete="name"
                  autoCapitalize="words"
                  placeholder="Your name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
            )}
            <Field label="Email">
              <input
                className={inputCls}
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Password">
              <input
                className={inputCls}
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                enterKeyHint="go"
                required
                minLength={8}
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className={cn(
                'inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary text-primary-foreground font-medium',
                'transition active:scale-[0.99] disabled:opacity-80',
              )}
            >
              {loading && <Spinner />}
              {loading
                ? mode === 'signin'
                  ? 'Signing in…'
                  : 'Creating account…'
                : mode === 'signin'
                  ? 'Sign in'
                  : 'Create account'}
            </button>
          </form>

          {/* While sign-up is shut there's nothing to switch to. */}
          {signupOpen && (
            <p className="mt-6 text-center text-sm text-muted-foreground">
              {mode === 'signin' ? "Don't have an account?" : 'Already have an account?'}{' '}
              <button
                type="button"
                className="font-medium text-foreground underline-offset-4 hover:underline active:opacity-60"
                onClick={() => {
                  setMode(mode === 'signin' ? 'signup' : 'signin')
                  setError(null)
                }}
              >
                {mode === 'signin' ? 'Sign up' : 'Sign in'}
              </button>
            </p>
          )}
          {!signupOpen && (
            <p className="mt-6 text-center text-sm text-pretty text-muted-foreground">
              New accounts aren’t open yet, so only existing users can sign in for now.
            </p>
          )}
        </div>
      </main>
    </div>
  )
}

function oauthRedirect(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const { redirect, url } = data as { redirect?: unknown; url?: unknown }
  return redirect === true && typeof url === 'string' ? url : null
}

// 16px on touch screens, so iOS doesn't zoom in on focus.
const inputCls =
  'h-11 w-full rounded-lg border border-input bg-background px-3.5 text-base outline-none pointer-fine:text-sm ' +
  'placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-ring transition'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </label>
  )
}

function Brand({ tone }: { tone?: 'onDark' }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={cn(
          'size-3.5 rounded-full bg-brand',
          tone === 'onDark' && 'ring-4 ring-primary-foreground/10',
        )}
      />
      <span className="text-lg font-bold tracking-tight">Todo</span>
    </div>
  )
}
