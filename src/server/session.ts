// Session helpers for server functions and the MCP endpoint.
import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from '@/lib/auth'

// `getRequestHeaders()` may return a `Headers` instance OR a plain object
// depending on the runtime/version, handle both so the cookie reliably reaches
// Better Auth during SSR (Object.entries on a Headers yields []).
function toHeaders(raw: unknown): Headers {
  if (raw instanceof Headers) return raw
  const h = new Headers()
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v == null) continue
      h.set(k, Array.isArray(v) ? v.join(', ') : String(v))
    }
  }
  return h
}

export async function getSessionUser() {
  const res = await getAuth().api.getSession({ headers: toHeaders(getRequestHeaders()) })
  return res?.user ?? null
}

export async function requireUserId(): Promise<string> {
  const u = await getSessionUser()
  if (!u) throw new Error('UNAUTHORIZED')
  return u.id
}
