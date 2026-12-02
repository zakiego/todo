// MCP server endpoint (Streamable HTTP, stateless) at /api/mcp. It serves legacy
// clients (initialize handshake) and spec 2026-07-28 clients (per-request
// `_meta`, mirrored headers) side by side; see src/server/mcp/protocol.ts. Two auth paths,
// both scoped to a single user:
//   1. OAuth 2.0 access token, the claude.ai connector (Better Auth `mcp` plugin).
//   2. Personal bearer token (todo_live_…), mcporter, Claude Code (scripts/mcp-token.mjs).
import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'
import type { DB } from '@/db'
import { getDb } from '@/db'
import { getAuth } from '@/lib/auth'
import { authenticate, extractToken, isPersonalToken } from '@/server/mcp/auth'
import { HEADER_MISMATCH, headerMismatch, isModernMessage, modernHttpStatus } from '@/server/mcp/protocol'
import { dispatch } from '@/server/mcp/server'

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-api-key, mcp-session-id, mcp-protocol-version, mcp-method, mcp-name',
  'access-control-expose-headers': 'mcp-session-id',
  'access-control-max-age': '86400',
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS, ...extra },
  })
}

// Resolve the calling user from either an OAuth access token or a personal
// bearer token. The token's prefix says which one it is, so each call costs a
// single lookup. Returns null if it doesn't authenticate.
async function resolveUserId(request: Request, db: DB): Promise<string | null> {
  if (isPersonalToken(extractToken(request))) {
    const personal = await authenticate(request, db)
    return personal ? personal.userId : null
  }
  try {
    const oauth = await getAuth().api.getMcpSession({ headers: request.headers })
    return oauth?.userId ?? null
  } catch {
    return null
  }
}

async function handlePost(request: Request): Promise<Response> {
  const db = getDb()
  const origin = new URL(request.url).origin
  const userId = await resolveUserId(request, db)
  if (!userId) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: missing or invalid credentials' } },
      401,
      { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` },
    )
  }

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
