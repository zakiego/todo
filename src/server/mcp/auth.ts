// Resolve an MCP personal bearer token (todo_live_…) to a user id. Tokens live
// in the `mcp_tokens` table and are minted out-of-band (scripts/mcp-token.mjs).
// Every request authenticated this way is scoped to the token's user.
import { waitUntil } from 'cloudflare:workers'
import type { DB } from '@/db'
import { extractToken, lookupToken, stampTokenUse } from './tokens'

export { extractToken, isPersonalToken } from './tokens'

export interface McpAuth {
  userId: string
  tokenId: string
  label: string
}

// MCP takes full-access tokens only: a `changes:read` token can't write.
export async function authenticate(request: Request, db: DB): Promise<McpAuth | null> {
  const row = await lookupToken(db, extractToken(request))
  if (!row || row.scope !== 'full') return null
  waitUntil(stampTokenUse(db, row.tokenId))
  return { userId: row.userId, tokenId: row.tokenId, label: row.label }
}
