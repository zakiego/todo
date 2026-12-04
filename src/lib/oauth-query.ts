// The signed OAuth query an MCP client's authorize request puts on /login and
// /consent (`?client_id=…&scope=…&sig=…&ba_param=…`). The page has to send it
// back untouched with the sign-in or the consent answer, which is how Better
// Auth picks the authorize request up again.
//
// It's read once, when the app's code first loads and before the router
// mounts, because the router then rewrites the address bar's query in its own
// format: it folds the repeated `ba_param` keys (the list of signed names) into
// one JSON value, after which the signature no longer checks out. __root.tsx
// imports this module so the copy is taken in time.

const initial = typeof window === 'undefined' ? null : { pathname: window.location.pathname, search: window.location.search }

/**
 * The signed query the page at `pathname` was opened with, keeping only the
 * signed parameters (as `@better-auth/oauth-provider/client` does), or
 * undefined when there's none.
 */
export function signedOAuthQuery(pathname: string): string | undefined {
  if (!initial || initial.pathname !== pathname) return undefined
  return pickSigned(initial.search)
}

export function pickSigned(search: string): string | undefined {
  const params = new URLSearchParams(search)
  const names = new Set(params.getAll('ba_param'))
  if (!params.has('sig') || !names.size) return undefined
  const signed = new URLSearchParams()
  for (const [key, value] of params) {
    if (key === 'sig' || key === 'ba_param' || names.has(key)) signed.append(key, value)
  }
  return signed.toString()
}

/** The params of a signed query, e.g. its `client_id` and `scope`. */
export function oauthParams(pathname: string): URLSearchParams {
  return new URLSearchParams(signedOAuthQuery(pathname) ?? '')
}
