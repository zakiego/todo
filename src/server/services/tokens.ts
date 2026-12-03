// Personal tokens (todo_live_…) made from Settings → Personal tokens, the same
// rows `pnpm mcp:token` mints: the desktop app, the CLI and Recall sign in with
// one. A token is shown once, when it's made; mcp_tokens.token keeps only its
// SHA-256 (hashToken), so a lost token is revoked and made again.
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { mcpTokens } from '@/db/schema'
import { hashToken, PERSONAL_TOKEN_PREFIX, TOKEN_SCOPES, type TokenScope } from '../mcp/tokens'

export const tokenInput = z.strictObject({
  label: z.string().trim().min(1, 'Give it a name').max(60),
  scope: z.enum(TOKEN_SCOPES).default('full'),
})
export type TokenInput = z.input<typeof tokenInput>

export interface PersonalTokenRow {
  id: string
  label: string
  scope: TokenScope
  createdAt: number
  lastUsedAt: number | null
}

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function toRow(r: typeof mcpTokens.$inferSelect): PersonalTokenRow {
  return {
    id: r.id,
    label: r.label,
    scope: (TOKEN_SCOPES as readonly string[]).includes(r.scope) ? (r.scope as TokenScope) : 'full',
    createdAt: r.createdAt.getTime(),
    lastUsedAt: r.lastUsedAt?.getTime() ?? null,
  }
}

/** The account's live tokens, newest first. */
export async function listTokens(db: DB, userId: string): Promise<PersonalTokenRow[]> {
  const rows = await db
    .select()
    .from(mcpTokens)
    .where(and(eq(mcpTokens.userId, userId), eq(mcpTokens.revoked, false)))
    .orderBy(desc(mcpTokens.createdAt))
  return rows.map(toRow)
}

/** Makes a token. The plaintext comes back this once and is never stored. */
export async function createToken(
  db: DB,
  userId: string,
  input: TokenInput,
): Promise<{ token: string; row: PersonalTokenRow }> {
  const { label, scope } = tokenInput.parse(input)
  // 24 random bytes, as scripts/mcp-token.mjs makes them.
  const token = PERSONAL_TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(24)))
  const [row] = await db
    .insert(mcpTokens)
    .values({
      id: 'mcptok_' + hex(crypto.getRandomValues(new Uint8Array(8))),
      token: await hashToken(token),
      userId,
      label,
      scope,
      createdAt: new Date(),
      revoked: false,
    })
    .returning()
  return { token, row: toRow(row) }
}

/** Revokes one of the account's tokens: anything signed in with it stops working. */
export async function revokeToken(db: DB, userId: string, id: string): Promise<{ id: string }> {
  const done = await db
    .update(mcpTokens)
    .set({ revoked: true })
    .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId)))
    .returning({ id: mcpTokens.id })
  if (!done.length) throw new Error('Token not found')
  return { id }
}
