// The OAuth 2.1 provider that lets MCP clients (the claude.ai connector) sign
// in to /api/mcp. It lives apart from src/lib/auth.ts, which needs the Worker
// env, so the tests can build the same provider on their own database.
//
// How the pieces fit:
// - `jwt()` signs the access tokens. They are JWTs bound to the MCP endpoint
//   (`aud` is MCP_PATH on this origin) and the endpoint checks them against
//   the keys in the `jwks` table, with no database read per call.
// - The issuer is the bare origin, not Better Auth's `/api/auth` base URL, so
//   discovery stays at the root `/.well-known/oauth-authorization-server`, the
//   address MCP clients try first.
// - Clients register themselves (RFC 7591 dynamic registration, no login
//   needed), which is how the claude.ai connector signs up.
// - A client asks the user once: the first authorize goes to /consent, and
//   after that the stored consent lets it straight through.
import { mcp } from '@better-auth/mcp'
import { jwt } from 'better-auth/plugins'
import {
  jwks,
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
} from '@/db/schema'

/** Where the MCP endpoint is served, on the app's own origin. */
export const MCP_PATH = '/api/mcp'

/** The origin with no trailing slash: the token issuer. */
export function oauthIssuer(baseURL: string): string {
  return baseURL.replace(/\/+$/, '')
}

/** The MCP endpoint's canonical URL, the audience every access token is bound to. */
export function mcpResource(baseURL: string): string {
  return `${oauthIssuer(baseURL)}${MCP_PATH}`
}

/**
 * The WWW-Authenticate value a 401 from /api/mcp carries: where the client
 * finds this endpoint's protected-resource metadata (RFC 9728, the copy at the
 * endpoint's own path, which is what `requireMcpAuth`'s challenges name too).
 */
export function mcpChallenge(origin: string): string {
  return `Bearer resource_metadata="${oauthIssuer(origin)}/.well-known/oauth-protected-resource${MCP_PATH}"`
}

/** The provider's tables for the Drizzle adapter's schema map. */
export const oauthTables = {
  oauthClient,
  oauthResource,
  oauthClientResource,
  oauthRefreshToken,
  oauthAccessToken,
  oauthConsent,
  oauthClientAssertion,
  jwks,
}

/**
 * The jwt + mcp plugins. Both check their URLs when built, so this runs at
 * request time (getAuth is lazy), never while a build or a test imports it.
 */
export function mcpOAuthPlugins(baseURL: string) {
  return [
    jwt({
      jwt: { issuer: oauthIssuer(baseURL) },
      // Sessions stay cookie-only: no `set-auth-jwt` header on every get-session.
      disableSettingJwtHeader: true,
    }),
    mcp({
      loginPage: '/login',
      consentPage: '/consent',
      resource: mcpResource(baseURL),
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // A client that leaves out application_type and calls back to a loopback
      // or custom-scheme URL (Claude Code, Cursor) registers as a native app.
      clientRegistrationDefaultApplicationType: 'infer',
    }),
  ] as const
}

/** Better Auth paths to switch off: the jwt plugin's session-to-JWT endpoint. */
export const OAUTH_DISABLED_PATHS = ['/token']
