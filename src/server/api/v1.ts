// The REST API under /api/v1 for the Focus timer, the countdown Timer and the
// pads, minus the Worker bits (the route passes the database), so the tests
// can call it with a plain Request. Each endpoint is a thin map onto one MCP
// tool (src/server/mcp/tools.ts): the same schema checks the input and the
// same handler runs, so the two surfaces can't drift. The changes feed has its
// own handler (changes.ts). Every endpoint here takes a `full` personal token.
import type { DB } from '@/db'
import { extractToken, lookupToken } from '@/server/mcp/tokens'
import type { PersonalToken } from '@/server/mcp/tokens'
import { runTool } from '@/server/mcp/server'
import { ACCOUNT_ENDPOINTS, handleAccount } from './account'

export interface V1Deps {
  db: DB
  /** Raw D1, which the tool context carries (only `query` reads it, and it has no endpoint here). */
  d1: D1Database
  /** Called once the token checks out, e.g. to stamp its last use. */
  onAuthenticated?: (token: PersonalToken) => void
  /** Whether the assistant is set up, for GET chat/threads. */
  chatEnabled?: boolean
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

interface Endpoint {
  method: Method
  /** Path under /api/v1, `:id` and `:action` matching one segment. */
  path: string
  tool: string
  summary: string
}

// Query parameters that are numbers; the rest are passed on as strings.
const NUMERIC = new Set(['limit'])

export const ENDPOINTS: Endpoint[] = [
  { method: 'GET', path: 'timer', tool: 'get_timer', summary: 'The countdown Timer, or null.' },
  { method: 'POST', path: 'timer', tool: 'start_timer', summary: 'Start it: { minutes?, seconds?, label?, replace? }.' },
  {
    method: 'POST',
    path: 'timer/:action',
    tool: 'timer_action',
    summary: 'pause | resume | add-minute | done | cancel.',
  },
  { method: 'GET', path: 'timer/runs', tool: 'list_timer_runs', summary: 'Its history: ?from=&to=&limit=.' },
  { method: 'PATCH', path: 'timer/runs/:id', tool: 'update_focus_session', summary: 'Change a run: { notes?, label? }.' },
  { method: 'DELETE', path: 'timer/runs/:id', tool: 'delete_focus_session', summary: 'Delete a run.' },
  { method: 'GET', path: 'focus', tool: 'get_focus', summary: 'The focus session or break running now, or null.' },
  {
    method: 'POST',
    path: 'focus',
    tool: 'start_focus',
    summary: 'Start one: { kind?, mode? (timer|stopwatch), minutes?, taskIds?, label? }.',
  },
  {
    method: 'POST',
    path: 'focus/:action',
    tool: 'focus_action',
    summary: 'pause | resume | stop | extend, on the running one or { id }.',
  },
  {
    method: 'GET',
    path: 'focus/sessions',
    tool: 'list_focus_sessions',
    summary: 'Focus history: ?from=&to=&taskId=&limit=.',
  },
  {
    method: 'PATCH',
    path: 'focus/sessions/:id',
    tool: 'update_focus_session',
    summary: 'Change one: { notes?, taskIds?, label?, focusedSeconds? }.',
  },
  { method: 'DELETE', path: 'focus/sessions/:id', tool: 'delete_focus_session', summary: 'Delete one.' },
  { method: 'GET', path: 'focus/stats', tool: 'focus_stats', summary: 'Focus totals: ?from=&to=&groupBy=day|task|project.' },
  { method: 'GET', path: 'scratchpad', tool: 'get_scratchpad', summary: 'The scratchpad.' },
  { method: 'PATCH', path: 'scratchpad', tool: 'update_scratchpad', summary: 'Change it: { text } or { append }.' },
  { method: 'GET', path: 'todo-pad', tool: 'get_todo_pad', summary: 'The Todo pad.' },
  { method: 'PATCH', path: 'todo-pad', tool: 'update_todo_pad', summary: 'Change it: { text } or { append }.' },
]

const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  })

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** The endpoint and its path parameters, or the methods the path takes. */
function match(method: string, path: string): { endpoint: Endpoint; params: Record<string, string> } | { allow: Method[] } {
  const parts = path.split('/').filter(Boolean)
  const allow: Method[] = []
  // A literal segment wins over a parameter: `timer/runs` is the list, not an action.
  const ranked = [...ENDPOINTS].sort((a, b) => a.path.split(':').length - b.path.split(':').length)
  let rank = 0
  for (const endpoint of ranked) {
    // A path a more literal pattern took is that pattern's, whatever the method.
    const own = endpoint.path.split(':').length
    if (own > rank && allow.length) break
    rank = own
    const pattern = endpoint.path.split('/')
    if (pattern.length !== parts.length) continue
    const params: Record<string, string> = {}
    const fits = pattern.every((seg, i) => {
      if (seg.startsWith(':')) {
        params[seg.slice(1)] = safeDecode(parts[i])
        return true
      }
      return seg === parts[i]
    })
    if (!fits) continue
    if (endpoint.method === method) return { endpoint, params }
    if (!allow.includes(endpoint.method)) allow.push(endpoint.method)
  }
  return { allow }
}

// What the tool is called with: the query string for a read, the JSON body for
// a write, and the path's parameters over both. An action in the path is
// written with hyphens (add-minute); the tool's is snake_case.
async function argsFor(request: Request, method: Method, params: Record<string, string>): Promise<unknown> {
  const args: Record<string, unknown> = {}
  if (method === 'GET') {
    for (const [key, value] of new URL(request.url).searchParams) {
      args[key] = NUMERIC.has(key) && /^\d+$/.test(value) ? Number(value) : value
    }
  } else if (method !== 'DELETE') {
    const text = await request.text()
    if (text.trim()) {
      const body: unknown = JSON.parse(text)
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SyntaxError('Body must be a JSON object')
      Object.assign(args, body)
    }
  }
  if (params.id !== undefined) args.id = params.id
  if (params.action !== undefined) args.action = params.action.replace(/-/g, '_')
  return args
}

export async function handleV1(request: Request, path: string, deps: V1Deps): Promise<Response> {
  const token = await lookupToken(deps.db, extractToken(request))
  if (!token) {
    return json({ error: 'Unauthorized: missing or invalid API key' }, 401, { 'www-authenticate': 'Bearer' })
  }
  if (token.scope !== 'full') return json({ error: 'This token can only read /api/v1/changes' }, 403)
  deps.onAuthenticated?.(token)

  // The index: what's here, for a client finding its way.
  if (!path.replace(/\/+$/, '')) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { allow: 'GET' })
    return json(
      {
        endpoints: [
          { method: 'GET', path: '/api/v1/changes', summary: 'The changes feed: ?cursor=&limit=.' },
          ...ENDPOINTS.map((e) => ({ method: e.method, path: `/api/v1/${e.path}`, summary: e.summary })),
          ...ACCOUNT_ENDPOINTS.map((e) => ({ method: e.method, path: `/api/v1/${e.path}`, summary: e.summary })),
        ],
      },
      200,
    )
  }

  const account = await handleAccount(request, path, token, deps)
  if (account) return account

  const found = match(request.method, path)
  if ('allow' in found) {
    return found.allow.length
      ? json({ error: 'Method not allowed' }, 405, { allow: found.allow.join(', ') })
      : json({ error: 'Not found' }, 404)
  }
  const { endpoint, params } = found

  let args: unknown
  try {
    args = await argsFor(request, endpoint.method, params)
  } catch (e) {
    return json({ error: e instanceof SyntaxError ? `Invalid JSON body: ${e.message}` : 'Invalid request' }, 400)
  }

  const run = await runTool({ db: deps.db, userId: token.userId, d1: deps.d1 }, endpoint.tool, args)
  if (run.ok) return json(run.value, 200)
  const error = run.error.replace(/^Error: /, '')
  return json({ error }, /not found/i.test(error) ? 404 : 400)
}
