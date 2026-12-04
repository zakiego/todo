// The OAuth consent screen. An MCP client (the claude.ai connector) asks here
// the first time it connects; once you allow it, Better Auth keeps the consent
// and later sign-ins go straight through. The answer goes back with the signed
// authorize request (src/lib/oauth-query.ts), and Better Auth replies with
// where to go next: the client's callback, with a code or with access_denied.
import { useEffect, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { authClient } from '@/lib/auth-client'
import { signedOAuthQuery } from '@/lib/oauth-query'
import { cn } from '@/lib/utils'

type Answer = 'allow' | 'deny'

export function ConsentScreen() {
  // Only the browser has the query (see oauth-query.ts), so the server renders
  // the waiting state and the page fills in after hydration.
  const [query, setQuery] = useState<string | null | undefined>(undefined)
  const [clientName, setClientName] = useState<string | null>(null)
  const [busy, setBusy] = useState<Answer | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const q = signedOAuthQuery('/consent') ?? null
    setQuery(q)
    const clientId = q ? new URLSearchParams(q).get('client_id') : null
    if (!clientId) return
    authClient
      .$fetch<{ client_name?: string }>('/oauth2/public-client', { query: { client_id: clientId } })
      .then((res) => setClientName(res.data?.client_name ?? null))
      .catch(() => {})
  }, [])

  async function answer(choice: Answer) {
    if (!query) return
    setError(null)
    setBusy(choice)
    try {
      const res = await authClient.$fetch<{ redirect?: boolean; url?: string }>('/oauth2/consent', {
        method: 'POST',
        body: { accept: choice === 'allow', oauth_query: query },
      })
      const url = res.data?.url
      if (res.error || !url) {
        setError(res.error?.message ?? 'Something went wrong. Please try again.')
        setBusy(null)
        return
      }
      window.location.href = url
    } catch {
      setError('Something went wrong. Please try again.')
      setBusy(null)
    }
  }

  const name = clientName || 'An app'

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center p-6 sm:p-10">
      <div className="w-full max-w-sm animate-rise">
        <div className="mb-10 flex items-center gap-2.5">
          <span className="size-3.5 rounded-full bg-brand" />
          <span className="text-lg font-bold tracking-tight">Todo</span>
        </div>

        {query === undefined ? (
          <Spinner />
        ) : query === null ? (
          <>
            <h2 className="text-2xl font-bold tracking-tight">This link has expired</h2>
            <p className="mt-1 text-sm text-pretty text-muted-foreground">
              Start connecting again from the app you were adding Todo to.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-2xl font-bold tracking-tight text-balance">Connect {name} to Todo?</h2>
            <p className="mt-1 text-sm text-pretty text-muted-foreground">
              {name} will be able to read and change your tasks, projects, notes and timers.
            </p>

            {error && (
              <p role="alert" className="mt-6 text-sm text-destructive">
                {error}
              </p>
            )}

            <div className="mt-8 space-y-3">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => answer('allow')}
                className={cn(
                  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary text-primary-foreground font-medium',
                  'transition active:scale-[0.99] disabled:opacity-80',
                )}
              >
                {busy === 'allow' && <Spinner />}
                Allow
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => answer('deny')}
                className={cn(
                  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-input bg-background font-medium',
                  'transition active:scale-[0.99] disabled:opacity-80',
                )}
              >
                {busy === 'deny' && <Spinner />}
                Deny
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
