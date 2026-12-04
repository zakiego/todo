import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { describe, expect, it } from 'vitest'
import { OAUTH_DISABLED_PATHS, mcpOAuthPlugins } from './mcp-oauth'
import { STATIC_TRUSTED_ORIGINS, trustedOrigins } from './trusted-origins'

const APP = 'https://todo.example.com'

const withOrigin = (origin: string) => new Request(`${APP}/`, { headers: { origin } })

describe('trustedOrigins', () => {
  it('lists claude.ai and nothing else without a request', () => {
    expect(trustedOrigins()).toEqual(['https://claude.ai'])
  })

  it('has no wildcard patterns', () => {
    for (const origin of STATIC_TRUSTED_ORIGINS) expect(origin).not.toContain('*')
  })

  it('adds the request origin when it is localhost', () => {
    expect(trustedOrigins(withOrigin('http://localhost:3000'))).toContain('http://localhost:3000')
    expect(trustedOrigins(withOrigin('http://127.0.0.1:55100'))).toContain('http://127.0.0.1:55100')
  })

  it('ignores any other request origin', () => {
    for (const origin of ['https://evil.workers.dev', 'http://localhost.evil.com', 'https://x.anthropic.com']) {
      expect(trustedOrigins(withOrigin(origin))).toEqual(['https://claude.ai'])
    }
  })
})

// A real Better Auth instance with this list, to pin down what the list gates.
function makeAuth() {
  return betterAuth({
    baseURL: APP,
    secret: 'unit-test-secret-not-used-anywhere-else',
    trustedOrigins,
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      oauthClient: [],
      oauthResource: [],
      oauthClientResource: [],
      oauthRefreshToken: [],
      oauthAccessToken: [],
      oauthConsent: [],
      oauthClientAssertion: [],
      jwks: [],
    }),
    disabledPaths: OAUTH_DISABLED_PATHS,
    emailAndPassword: { enabled: true },
    plugins: [...mcpOAuthPlugins(APP)],
    logger: { disabled: true },
    // Better Auth skips its origin check when NODE_ENV is "test"; turn it back on.
    advanced: { disableOriginCheck: false },
  })
}

const post = (path: string, headers: Record<string, string>, body: unknown) =>
  makeAuth().handler(
    new Request(`${APP}/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
  )

const signOutFrom = (origin: string) =>
  post('/sign-out', { origin, cookie: 'better-auth.session_token=x' }, {})

const signInFrom = (origin: string) =>
  post(
    '/sign-in/email',
    { origin, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' },
    { email: 'nobody@example.com', password: 'password123' },
  )

describe('Better Auth origin check with this list', () => {
  it('turns away a cookie-carrying POST from any workers.dev or anthropic.com page', async () => {
    expect((await signOutFrom('https://evil.workers.dev')).status).toBe(403)
    expect((await signOutFrom('https://x.anthropic.com')).status).toBe(403)
    expect((await signOutFrom('https://x.claude.ai')).status).toBe(403)
  })

  it('turns away a cross-site sign-in from a workers.dev page', async () => {
    expect((await signInFrom('https://evil.workers.dev')).status).toBe(403)
  })

  it('still trusts the app origin without listing it', async () => {
    expect((await signOutFrom(APP)).status).toBe(200)
    // 401: the origin passed and the made-up credentials didn't.
    expect((await signInFrom(APP)).status).toBe(401)
  })

  it('still trusts claude.ai and localhost', async () => {
    expect((await signOutFrom('https://claude.ai')).status).toBe(200)
    expect((await signOutFrom('http://localhost:3000')).status).toBe(200)
  })

  it("doesn't origin-check the connector's client registration", async () => {
    const res = await post(
      '/oauth2/register',
      { origin: 'https://claude.ai' },
      {
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
    )
    expect(res.status).toBe(201)
  })
})
