// The signed OAuth query an MCP client's authorize request puts on /login and
// /consent (`?client_id=…&scope=…&sig=…&ba_param=…`). The page has to send it
// back untouched with the sign-in or the consent answer, which is how Better
// Auth picks the authorize request up again.
//
// The router writes search params in its own format: it folds the repeated
// `ba_param` keys (the list of signed names) into one JSON value, after which
// the signature no longer checks out. On the server that's worse than a
// rewritten address bar: a request whose query isn't in the router's format
// gets a redirect to the folded copy before the page renders. The router's
// output rewrite (src/router.tsx) unfolds the list again with
// `unfoldSignedParams`, so the signed query survives both.
//
// It's still read once, when the app's code first loads and before the
// router mounts. __root.tsx imports this module so the copy is taken in time.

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

/**
 * Turns a folded `ba_param=["a","b"]` back into `ba_param=a&ba_param=b`, in
 * place and at the same position, so the URL matches what Better Auth signed.
 * Leaves every other URL alone.
 */
export function unfoldSignedParams(url: URL): URL {
  const folded = url.searchParams.get('ba_param')
  if (!folded?.startsWith('[') || url.searchParams.getAll('ba_param').length !== 1) return url
  let names: unknown
  try {
    names = JSON.parse(folded)
  } catch {
    return url
  }
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) return url
  const unfolded = new URLSearchParams()
  for (const [key, value] of url.searchParams) {
    if (key === 'ba_param') for (const name of names) unfolded.append(key, name)
    else unfolded.append(key, value)
  }
  url.search = unfolded.toString()
  return url
}

/** The params of a signed query, e.g. its `client_id` and `scope`. */
export function oauthParams(pathname: string): URLSearchParams {
  return new URLSearchParams(signedOAuthQuery(pathname) ?? '')
}
