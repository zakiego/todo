// GET /api/v1/changes, minus the Worker bits (the route passes the database,
// the base URL and the clock), so the tests can call it with a plain Request.
// Read-only: a personal token of either scope (`full` or `changes:read`) works.
import type { DB } from '@/db'
import { extractToken, lookupToken } from '@/server/mcp/tokens'
import type { PersonalToken } from '@/server/mcp/tokens'
import { CHANGES_LIMIT_DEFAULT, CHANGES_LIMIT_MAX, decodeCursor, listFeed } from '@/server/services/changes'

// Where item links point when the environment doesn't say.
export const DEFAULT_BASE_URL = 'https://todo.zakiego.com'

export interface ChangesDeps {
  db: DB
  baseUrl: string
  now?: Date
  /** Called once the token checks out, e.g. to stamp its last use. */
  onAuthenticated?: (token: PersonalToken) => void
}

// The same `{ error }` body the app's other REST endpoints (/api/chat) send.
const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  })

export async function handleChanges(request: Request, deps: ChangesDeps): Promise<Response> {
  const token = await lookupToken(deps.db, extractToken(request))
  if (!token) {
    return json({ error: 'Unauthorized: missing or invalid API key' }, 401, { 'www-authenticate': 'Bearer' })
  }
  deps.onAuthenticated?.(token)

  const params = new URL(request.url).searchParams
  let limit = CHANGES_LIMIT_DEFAULT
  const rawLimit = params.get('limit')
  if (rawLimit !== null) {
    limit = /^\d{1,4}$/.test(rawLimit) ? Number(rawLimit) : 0
    if (limit < 1 || limit > CHANGES_LIMIT_MAX) {
      return json({ error: `limit must be a whole number from 1 to ${CHANGES_LIMIT_MAX}` }, 400)
    }
  }
  const cursor = params.get('cursor') || null
  if (cursor && !decodeCursor(cursor)) return json({ error: 'Invalid cursor' }, 400)

  const page = await listFeed(deps.db, token.userId, { cursor, limit, baseUrl: deps.baseUrl, now: deps.now })
  return json(page, 200)
}
