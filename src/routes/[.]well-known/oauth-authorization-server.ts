// OAuth 2.0 Authorization Server Metadata (RFC 8414) at the site root, so MCP
// clients (the claude.ai connector) can discover the authorize/token/register
// endpoints. Served by the Better Auth `mcp` plugin.
import { createFileRoute } from '@tanstack/react-router'
import { oAuthDiscoveryMetadata } from 'better-auth/plugins'
import { getAuth } from '@/lib/auth'

export const Route = createFileRoute('/.well-known/oauth-authorization-server')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => oAuthDiscoveryMetadata(getAuth())(request),
    },
  },
})
