// OAuth discovery at the site root, for MCP clients (the claude.ai connector).
// Better Auth lives under /api/auth, but its OAuth plugins answer these
// documents from the request path before routing, so every /.well-known
// request is handed to it as is:
//   /.well-known/oauth-protected-resource[/api/mcp]  RFC 9728, the MCP endpoint
//     and the authorization server that guards it (`@better-auth/mcp`).
//   /.well-known/oauth-authorization-server          RFC 8414, the authorize,
//   /.well-known/openid-configuration                token and register URLs
//     (`@better-auth/oauth-provider`; the issuer is the bare origin).
// Anything else is a 404 from Better Auth. CORS is open so a browser-based MCP
// client can read them too.
import { createFileRoute } from '@tanstack/react-router'
import { getAuth } from '@/lib/auth'

async function discovery(request: Request): Promise<Response> {
  const res = await getAuth().handler(request)
  const headers = new Headers(res.headers)
  headers.set('access-control-allow-origin', '*')
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

export const Route = createFileRoute('/.well-known/$')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => discovery(request),
      HEAD: ({ request }: { request: Request }) => discovery(request),
      OPTIONS: () =>
        new Response(null, {
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET, HEAD, OPTIONS',
            'access-control-allow-headers': 'mcp-protocol-version',
            'access-control-max-age': '86400',
          },
        }),
    },
  },
})
