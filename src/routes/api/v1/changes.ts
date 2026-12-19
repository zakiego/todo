// Read-only changes feed for Recall: GET /api/v1/changes?cursor=&limit=.
// Tasks, projects and deletes as one stream; see src/server/services/changes.ts.
import { createFileRoute } from '@tanstack/react-router'
import { env, waitUntil } from 'cloudflare:workers'
import { getDb } from '@/db'
import { DEFAULT_BASE_URL, handleChanges } from '@/server/api/changes'
import { stampTokenUse } from '@/server/mcp/tokens'

export const Route = createFileRoute('/api/v1/changes')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => {
        const db = getDb()
        return handleChanges(request, {
          db,
          // BETTER_AUTH_URL is the app's public origin (a var in cloudflare.config.ts).
          baseUrl: env.BETTER_AUTH_URL || DEFAULT_BASE_URL,
          onAuthenticated: (token) => waitUntil(stampTokenUse(db, token.tokenId)),
        })
      },
    },
  },
})
