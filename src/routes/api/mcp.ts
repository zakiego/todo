// MCP server endpoint (Streamable HTTP, stateless) at /api/mcp. It serves legacy
// clients (initialize handshake) and spec 2026-07-28 clients (per-request
// `_meta`, mirrored headers) side by side; see src/server/mcp/protocol.ts. Two auth paths,
// both scoped to a single user:
//   1. OAuth 2.1 access token, the claude.ai connector (`@better-auth/mcp`): a
//      JWT bound to this endpoint, whose `sub` is the user.
//   2. Personal bearer token (todo_live_…), mcporter, Claude Code (scripts/mcp-token.mjs).
import { createFileRoute } from '@tanstack/react-router'
import { requireMcpAuth } from '@better-auth/mcp'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import { getAuth } from '@/lib/auth'
import { mcpChallenge, mcpResource, oauthIssuer } from '@/lib/mcp-oauth'
import { authenticate, extractToken, isPersonalToken } from '@/server/mcp/auth'
import { HEADER_MISMATCH, headerMismatch, isModernMessage, modernHttpStatus } from '@/server/mcp/protocol'
import { dispatch } from '@/server/mcp/server'

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-api-key, mcp-session-id, mcp-protocol-version, mcp-method, mcp-name, dpop',
  'access-control-expose-headers': 'mcp-session-id, www-authenticate',
  'access-control-max-age': '86400',
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS, ...extra },
  })
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers)
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

function unauthorized(request: Request): Response {
  return json(
    { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: missing or invalid credentials' } },
    401,
    { 'www-authenticate': mcpChallenge(new URL(request.url).origin) },
  )
}

// The token's prefix says which kind it is, so each call costs one check. A
// personal token is looked up in mcp_tokens. Any other token goes to
// `requireMcpAuth`, which checks the JWT's signature (keys read in-process),
// issuer, audience and expiry, and answers a bad one with its own 401 and the
// same kind of WWW-Authenticate challenge.
async function handlePost(request: Request): Promise<Response> {
  const token = extractToken(request)
  // `extractToken` only reads Bearer, so a DPoP-bound token still goes on.
  if (!token && !request.headers.has('authorization')) return unauthorized(request)
  if (isPersonalToken(token)) {
    const personal = await authenticate(request, getDb())
    return personal ? serve(request, personal.userId) : unauthorized(request)
  }
  const verified = requireMcpAuth(
    getAuth(),
    (req, claims) => (claims.sub ? serve(req, claims.sub) : unauthorized(req)),
    { resource: mcpResource(env.BETTER_AUTH_URL), issuer: oauthIssuer(env.BETTER_AUTH_URL) },
  )
  return withCors(await verified(request))
}

async function serve(request: Request, userId: string): Promise<Response> {
  const db = getDb()
  const origin = new URL(request.url).origin

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400)
  }

  const ctx = { db, userId, d1: env.DB }

  // A 2026-07-28 request is a single message whose mirrored headers must agree
  // with its body, and its errors carry the HTTP status the spec pins to them.
  if (!Array.isArray(body) && isModernMessage(body)) {
    const id = (body as { id?: string | number | null }).id ?? null
    const mismatch = headerMismatch(request.headers, body)
    if (mismatch) return json({ jsonrpc: '2.0', id, error: { code: HEADER_MISMATCH, message: mismatch } }, 400)
    const r = await dispatch(body, ctx, origin)
    if (!r) return new Response(null, { status: 202, headers: CORS })
    return json(r, modernHttpStatus(r.error?.code))
  }
  if (Array.isArray(body) && body.some(isModernMessage)) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: batches are not part of protocol 2026-07-28' } }, 400)
  }

  const messages = Array.isArray(body) ? body : [body]
  const responses = []
  for (const m of messages) {
    const r = await dispatch(m, ctx, origin)
    if (r) responses.push(r)
  }

  if (!responses.length) return new Response(null, { status: 202, headers: CORS })
  return json(Array.isArray(body) ? responses : responses[0])
}

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handlePost(request),
      GET: () =>
        json(
          { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method Not Allowed: use POST' } },
          405,
          { allow: 'POST, OPTIONS' },
        ),
      OPTIONS: () => new Response(null, { status: 204, headers: CORS }),
    },
  },
})
