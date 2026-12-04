// The MCP OAuth provider end to end, on a SQLite built from the shipped
// migrations with the same Drizzle schema map as production: a client
// registers the way the claude.ai connector does, a signed-in user allows it
// on /consent, the code becomes a JWT, and `requireMcpAuth` accepts it for the
// MCP endpoint. That also proves the migrations hold every column Better Auth
// writes (its schema check fails the requests otherwise).
import { requireMcpAuth } from '@better-auth/mcp'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { describe, expect, it } from 'vitest'
import { account, session, user, verification } from '@/db/schema'
import { freshDb } from '@/server/services/test-db'
import { pickSigned } from './oauth-query'
import { OAUTH_DISABLED_PATHS, mcpChallenge, mcpOAuthPlugins, mcpResource, oauthIssuer, oauthTables } from './mcp-oauth'

const APP = 'https://todo.example.com'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

function makeAuth() {
  return betterAuth({
    baseURL: APP,
    secret: 'unit-test-secret-not-used-anywhere-else',
    database: drizzleAdapter(freshDb(), {
      provider: 'sqlite',
      schema: { user, session, account, verification, ...oauthTables },
    }),
    disabledPaths: OAUTH_DISABLED_PATHS,
    emailAndPassword: { enabled: true },
    plugins: [...mcpOAuthPlugins(APP)],
    logger: { disabled: true },
  })
}

type Auth = ReturnType<typeof makeAuth>

const call = (auth: Auth, path: string, init: RequestInit = {}) =>
  auth.handler(new Request(`${APP}${path}`, { redirect: 'manual', ...init }))

async function register(auth: Auth) {
  const res = await call(auth, '/api/auth/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  return { status: res.status, body: (await res.json()) as { client_id: string } }
}

async function signUp(auth: Auth): Promise<string> {
  const res = await call(auth, '/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP },
    body: JSON.stringify({ email: 'ada@example.com', password: 'password123', name: 'Ada' }),
  })
  expect(res.status).toBe(200)
  const cookie = res.headers.getSetCookie().find((c) => c.includes('better-auth.session_token='))
  return cookie!.split(';')[0]
}

async function pkce() {
  const verifier = 'v'.repeat(43)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return { verifier, challenge }
}

describe('MCP OAuth provider', () => {
  it('serves discovery from the root with the origin as issuer', async () => {
    const auth = makeAuth()
    const as = await call(auth, '/.well-known/oauth-authorization-server')
    expect(as.status).toBe(200)
    const meta = (await as.json()) as Record<string, string>
    expect(meta.issuer).toBe(APP)
    expect(meta.authorization_endpoint).toBe(`${APP}/api/auth/oauth2/authorize`)
    expect(meta.token_endpoint).toBe(`${APP}/api/auth/oauth2/token`)
    expect(meta.registration_endpoint).toBe(`${APP}/api/auth/oauth2/register`)

    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp']) {
      const prm = await call(auth, path)
      expect(prm.status).toBe(200)
      expect(await prm.json()).toMatchObject({ resource: `${APP}/api/mcp`, authorization_servers: [APP] })
    }
  })

  it('registers the claude.ai connector without a login', async () => {
    const { status, body } = await register(makeAuth())
    expect(status).toBe(201)
    expect(body.client_id).toBeTruthy()
  })

  it('asks once on /consent, then issues a JWT the MCP endpoint accepts', async () => {
    const auth = makeAuth()
    const { body: client } = await register(auth)
    const cookie = await signUp(auth)
    const { verifier, challenge } = await pkce()
    const authorize = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: CALLBACK,
      scope: 'openid offline_access',
      state: 'xyz',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: mcpResource(APP),
    })

    // First time: the consent screen, with the signed query to send back.
    const first = await call(auth, `/api/auth/oauth2/authorize?${authorize}`, { headers: { cookie } })
    const consentUrl = new URL(first.headers.get('location')!, APP)
    expect(consentUrl.pathname).toBe('/consent')
    expect(consentUrl.searchParams.get('sig')).toBeTruthy()

    const consent = await call(auth, '/api/auth/oauth2/consent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP, cookie },
      body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) }),
    })
    expect(consent.status).toBe(200)
    const back = new URL(((await consent.json()) as { url: string }).url)
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK)
    expect(back.searchParams.get('state')).toBe('xyz')
    const code = back.searchParams.get('code')!

    // Next time the stored consent lets it straight through.
    const again = await call(auth, `/api/auth/oauth2/authorize?${authorize}`, { headers: { cookie } })
    expect(again.headers.get('location')).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=/)

    const token = await call(auth, '/api/auth/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: client.client_id,
        code_verifier: verifier,
        resource: mcpResource(APP),
      }),
    })
    expect(token.status).toBe(200)
    const tokens = (await token.json()) as { access_token: string; refresh_token?: string }
    expect(tokens.access_token.split('.')).toHaveLength(3)
    expect(tokens.refresh_token).toBeTruthy()

    const protect = requireMcpAuth(auth, (_req, claims) => Response.json({ sub: claims.sub }), {
      resource: mcpResource(APP),
      issuer: oauthIssuer(APP),
    })
    const ok = await protect(
      new Request(`${APP}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${tokens.access_token}` } }),
    )
    expect(ok.status).toBe(200)
    const me = await auth.api.getSession({ headers: new Headers({ cookie }) })
    expect(await ok.json()).toEqual({ sub: me?.user.id })

    const bad = await protect(new Request(`${APP}/api/mcp`, { method: 'POST', headers: { authorization: 'Bearer nope' } }))
    expect(bad.status).toBe(401)
    expect(bad.headers.get('www-authenticate')).toContain(`resource_metadata="${APP}/.well-known/oauth-protected-resource/api/mcp"`)
  })

  it('sends a signed-out authorize to /login, and the sign-in there carries it on', async () => {
    const auth = makeAuth()
    const { body: client } = await register(auth)
    await signUp(auth)
    const { challenge } = await pkce()
    const authorize = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: CALLBACK,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: mcpResource(APP),
    })
    const first = await call(auth, `/api/auth/oauth2/authorize?${authorize}`)
    const loginUrl = new URL(first.headers.get('location')!, APP)
    expect(loginUrl.pathname).toBe('/login')

    // What /login sends (src/lib/oauth-query.ts picks the signed part).
    const oauthQuery = pickSigned(loginUrl.search)
    expect(oauthQuery).toBeTruthy()
    const signIn = await call(auth, '/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP, 'sec-fetch-mode': 'cors' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'password123', oauth_query: oauthQuery }),
    })
    expect(signIn.status).toBe(200)
    const next = (await signIn.json()) as { redirect?: boolean; url?: string }
    expect(next.redirect).toBe(true)
    expect(new URL(next.url!, APP).pathname).toBe('/consent')
  })

  it('points a 401 at the protected-resource metadata of /api/mcp', () => {
    expect(mcpChallenge(APP)).toBe(`Bearer resource_metadata="${APP}/.well-known/oauth-protected-resource/api/mcp"`)
  })
})
