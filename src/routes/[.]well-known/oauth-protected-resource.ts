// OAuth 2.0 Protected Resource Metadata (RFC 9728) at the site root. The MCP
// endpoint's 401 points here via WWW-Authenticate; this advertises the
// authorization server so the claude.ai connector can start the OAuth flow.
import { createFileRoute } from '@tanstack/react-router'
import { oAuthProtectedResourceMetadata } from 'better-auth/plugins'
import { getAuth } from '@/lib/auth'

export const Route = createFileRoute('/.well-known/oauth-protected-resource')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => oAuthProtectedResourceMetadata(getAuth())(request),
    },
  },
})
