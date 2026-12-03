// The REST API for the Focus timer, the countdown Timer and the pads, at
// /api/v1/* (the changes feed keeps its own route, which wins over this one).
// See src/server/api/v1.ts for the endpoints.
import { createFileRoute } from '@tanstack/react-router'
import { env, waitUntil } from 'cloudflare:workers'
import { getDb } from '@/db'
import { handleV1 } from '@/server/api/v1'
import { stampTokenUse } from '@/server/mcp/tokens'
import { chatEnabled, type ChatEnv } from '@/server/assistant/model'

function handle({ request, params }: { request: Request; params: { _splat?: string } }): Promise<Response> {
  const db = getDb()
  return handleV1(request, params._splat ?? '', {
    db,
    d1: env.DB,
    onAuthenticated: (token) => waitUntil(stampTokenUse(db, token.tokenId)),
    chatEnabled: chatEnabled(env as unknown as ChatEnv),
  })
}

export const Route = createFileRoute('/api/v1/$')({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      // No endpoint takes PUT, but it still gets the API's 405 instead of the app's page.
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
})
