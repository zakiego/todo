// The origins Better Auth trusts besides its own baseURL. It always trusts the
// baseURL's origin (BETTER_AUTH_URL, https://todo.zakiego.com in production), so
// that one isn't listed. Better Auth checks the list against the Origin header of
// every sign-in and sign-up and of any other POST to /api/auth that carries a
// cookie, and against callbackURL-style parameters. A pattern here is a site
// that can make those requests with your session, so no wildcards.
//
// The claude.ai connector doesn't need any of this: it registers and swaps its
// code for a token from claude.ai's servers without our cookies, which Better
// Auth doesn't origin-check, and the mcp plugin checks redirect_uri against the
// client's registered list, not this one. `https://claude.ai` stays as the one
// origin the connector runs on, in case a Better Auth upgrade starts checking it.
export const STATIC_TRUSTED_ORIGINS: readonly string[] = ['https://claude.ai']

// Local dev: trust whatever localhost port the server is on. Parallel checkouts
// each run on their own port, so the served origin rarely equals
// BETTER_AUTH_URL, and pinning one port in .dev.vars breaks login ("Invalid
// origin: http://localhost:<port>").
const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/

export function trustedOrigins(request?: Request): string[] {
  const origins = [...STATIC_TRUSTED_ORIGINS]
  const origin = request?.headers?.get('origin')
  if (origin && LOCALHOST_ORIGIN.test(origin)) origins.push(origin)
  return origins
}
