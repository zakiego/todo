// Personal bearer tokens (todo_live_…): reading one off a request and looking
// it up. Kept apart from auth.ts, which needs `cloudflare:workers`, so plain
// unit tests can import it.
import { and, eq, inArray } from 'drizzle-orm'
import type { DB } from '@/db'
import { mcpTokens } from '@/db/schema'

// Every personal token is minted with this prefix; anything else is an OAuth
// access token.
export const PERSONAL_TOKEN_PREFIX = 'todo_live_'

// The prefix tokens had while the app was called Oslo. They keep working.
export const LEGACY_TOKEN_PREFIX = 'oslo_live_'

export function isPersonalToken(token: string | null | undefined): token is string {
  return !!token && (token.startsWith(PERSONAL_TOKEN_PREFIX) || token.startsWith(LEGACY_TOKEN_PREFIX))
}

// mcp_tokens.token holds this, never the token itself, so a copy of the
// database (a D1 export, a `pnpm db:pull` dump) hands over no working key.
// scripts/mcp-token.mjs hashes the same way with node:crypto.
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// What a token may reach. `full` is MCP plus every REST endpoint; `changes:read`
// is only the read-only changes feed (/api/v1/changes), for Recall.
export const TOKEN_SCOPES = ['full', 'changes:read'] as const
export type TokenScope = (typeof TOKEN_SCOPES)[number]

export interface PersonalToken {
  userId: string
  tokenId: string
  label: string
  scope: TokenScope
}

// The token comes from `Authorization: Bearer <t>` or `X-API-Key: <t>`, and
// never from the URL, which ends up in access logs and browser history.
export function extractToken(request: Request): string | null {
  const auth = request.headers.get('authorization')
  if (auth && auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim()
  const apiKey = request.headers.get('x-api-key')
  if (apiKey) return apiKey.trim()
  return null
}

// The live (not revoked) personal token, or null. A scope this build doesn't
// know reaches nothing.
export async function lookupToken(db: DB, token: string | null): Promise<PersonalToken | null> {
  if (!isPersonalToken(token)) return null
  const hash = await hashToken(token)
  const [row] = await db
    .select({ id: mcpTokens.id, userId: mcpTokens.userId, label: mcpTokens.label, scope: mcpTokens.scope })
    .from(mcpTokens)
    // The plaintext entry matches rows minted before tokens were hashed, until
    // `node scripts/mcp-token.mjs --hash-existing` has run on that database. It
    // comes out once it has.
    .where(and(inArray(mcpTokens.token, [hash, token]), eq(mcpTokens.revoked, false)))
    .limit(1)
  if (!row || !(TOKEN_SCOPES as readonly string[]).includes(row.scope)) return null
  return { userId: row.userId, tokenId: row.id, label: row.label, scope: row.scope as TokenScope }
}

// Best-effort usage stamp. The caller hands it to waitUntil, so the request
// never waits on it and a failed write can't fail the request.
export function stampTokenUse(db: DB, tokenId: string): Promise<void> {
  return db
    .update(mcpTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpTokens.id, tokenId))
    .then(
      () => {},
      () => {},
    )
}
