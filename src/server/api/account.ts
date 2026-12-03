// REST endpoints under /api/v1 for what isn't an MCP tool: the account's
// personal tokens and the assistant's conversations. The desktop app draws
// Settings → Personal tokens and the assistant panel with them, signed in with
// a full token, as the web app does with its session. Kept out of MCP on
// purpose: an AI assistant has no business minting tokens or reading its own
// transcripts through a tool.
import type { DB } from '@/db'
import type { ChatThreadData, ChatThreadSummary } from '@/lib/chat'
import { isInterrupted, toChatMessages } from '../assistant/history'
import type { PersonalToken } from '../mcp/tokens'
import * as chatSvc from '../services/chat'
import * as tokenSvc from '../services/tokens'

export interface AccountDeps {
  db: DB
  /** Whether the assistant is set up on this server (GATEWAY_KEY). */
  chatEnabled?: boolean
}

export const ACCOUNT_ENDPOINTS = [
  { method: 'GET', path: 'tokens', summary: 'Your personal tokens.' },
  { method: 'POST', path: 'tokens', summary: 'Make one: { label, scope? (full|changes:read) }. Its token is in the answer, once.' },
  { method: 'DELETE', path: 'tokens/:id', summary: 'Revoke one.' },
  { method: 'GET', path: 'chat/threads', summary: "The assistant's conversations, and whether it's set up." },
  { method: 'GET', path: 'chat/threads/:id', summary: 'One conversation, every message.' },
  { method: 'DELETE', path: 'chat/threads/:id', summary: 'Delete a conversation.' },
] as const

const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  })

/** The answer for an account path, or null when the path isn't one of these. */
export async function handleAccount(
  request: Request,
  path: string,
  token: PersonalToken,
  deps: AccountDeps,
): Promise<Response | null> {
  const parts = path.split('/').filter(Boolean)
  const userId = token.userId
  const method = request.method
  try {
    if (parts[0] === 'tokens' && parts.length <= 2) {
      if (parts.length === 1 && method === 'GET') return json(await tokenSvc.listTokens(deps.db, userId), 200)
      if (parts.length === 1 && method === 'POST') {
        const body: unknown = await request.json().catch(() => null)
        const parsed = tokenSvc.tokenInput.safeParse(body)
        if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400)
        return json(await tokenSvc.createToken(deps.db, userId, parsed.data), 201)
      }
      if (parts.length === 2 && method === 'DELETE') {
        if (parts[1] === token.tokenId) return json({ error: "That's the token this request signed in with." }, 400)
        return json(await tokenSvc.revokeToken(deps.db, userId, decodeURIComponent(parts[1])), 200)
      }
      return json({ error: 'Method not allowed' }, 405, { allow: parts.length === 1 ? 'GET, POST' : 'DELETE' })
    }
    if (parts[0] === 'chat' && parts[1] === 'threads' && parts.length <= 3) {
      if (parts.length === 2 && method === 'GET') {
        const threads = await chatSvc.listThreads(deps.db, userId)
        const summaries: ChatThreadSummary[] = threads.map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt.getTime() }))
        return json({ enabled: !!deps.chatEnabled, threads: summaries }, 200)
      }
      const id = parts.length === 3 ? decodeURIComponent(parts[2]) : ''
      if (id && method === 'GET') {
        const found = await chatSvc.getThread(deps.db, userId, id)
        if (!found) return json({ error: 'Conversation not found' }, 404)
        const data: ChatThreadData = {
          id: found.thread.id,
          title: found.thread.title,
          updatedAt: found.thread.updatedAt.getTime(),
          messages: toChatMessages(found.messages),
          interrupted: isInterrupted(found.messages),
        }
        return json(data, 200)
      }
      if (id && method === 'DELETE') return json(await chatSvc.deleteThread(deps.db, userId, id), 200)
      return json({ error: 'Method not allowed' }, 405, { allow: id ? 'GET, DELETE' : 'GET' })
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Something went wrong'
    return json({ error }, /not found/i.test(error) ? 404 : 400)
  }
  return null
}
