// Better Auth (email + password) on Cloudflare D1 via Drizzle, plus an MCP OAuth
// 2.1 provider so agent clients (the claude.ai connector) can sign in
// (src/lib/mcp-oauth.ts). Lazily constructed so the D1 binding is resolved
// within a request.
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import { signupEnabled, type SignupEnv } from '@/server/signup'
import { trustedOrigins } from '@/lib/trusted-origins'
import { GOOGLE_CALENDAR_SCOPE, googleOAuthConfig, type GoogleEnv } from '@/lib/google-calendar'
import { OAUTH_DISABLED_PATHS, mcpOAuthPlugins, oauthTables } from '@/lib/mcp-oauth'
import { account, session, user, verification } from '@/db/schema'

function buildAuth() {
  const google = googleOAuthConfig(env as unknown as GoogleEnv)
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Origins trusted besides baseURL's own: claude.ai, and localhost in dev.
    // The rules and the reasons are in src/lib/trusted-origins.ts.
    trustedOrigins,
    database: drizzleAdapter(getDb(), {
      provider: 'sqlite',
      schema: { user, session, account, verification, ...oauthTables },
    }),
    disabledPaths: OAUTH_DISABLED_PATHS,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      // Sign-up stays shut until SIGNUP_ENABLED is "true" (src/server/signup.ts).
      disableSignUp: !signupEnabled(env as unknown as SignupEnv),
    },
    // Google is here only to link a calendar to an account that already exists
    // (Settings → Google Calendar), never to sign in or sign up: the hook below
    // shuts the social sign-in route. Offline access plus a forced consent screen
    // is what makes Google hand over a refresh token every time, which Better
    // Auth then uses to refresh the access token (`getAccessToken`). The provider
    // is left out until both keys are set, and Settings says so.
    socialProviders: google
      ? {
          google: {
            clientId: google.clientId,
            clientSecret: google.clientSecret,
            accessType: 'offline',
            prompt: 'select_account consent',
            scope: [GOOGLE_CALENDAR_SCOPE],
            disableSignUp: true,
            disableImplicitSignUp: true,
          },
        }
      : undefined,
    account: {
      // Refresh and access tokens are encrypted with BETTER_AUTH_SECRET at rest.
      encryptOAuthTokens: true,
      // The Google account holding the calendar may use another address than the
      // Todo account, and linking mustn't rename the Todo user.
      // No implicit linking either: a Google sign-in that somehow got past the
      // hook still couldn't attach itself to the Todo user with the same email.
      accountLinking: { allowDifferentEmails: true, updateUserInfoOnLink: false, disableImplicitLinking: true },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/social') {
          throw new APIError('FORBIDDEN', { message: 'Sign in with your email and password.' })
        }
      }),
    },
    // Keep a signed copy of the session in a cookie, so most requests resolve
    // the user without the two D1 reads a session lookup costs. The price: a
    // revoked session stays valid for up to 5 minutes, fine for one user.
    session: {
      // 90 days, sliding (Better Auth refreshes it once a day). The default 7
      // would sign you out of a home-screen app about once a week, which reads
      // as the app being broken rather than as a security measure.
      expiresIn: 60 * 60 * 24 * 90,
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    // The `mcp` plugin turns this app into an OAuth 2.1 provider for MCP clients.
    // A signed-out authorize request goes to /login, which resumes the flow
    // after sign-in, and a client's first one asks on /consent.
    // `tanstackStartCookies` must be last so it forwards `Set-Cookie` headers
    // set by other plugins' hooks.
    plugins: [...mcpOAuthPlugins(env.BETTER_AUTH_URL), tanstackStartCookies()],
  })
}

let _auth: ReturnType<typeof buildAuth> | null = null

export function getAuth(): ReturnType<typeof buildAuth> {
  if (!_auth) _auth = buildAuth()
  return _auth
}
