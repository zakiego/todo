// DEV-ONLY one-step login. Navigate to /api/dev-login → land logged-in on `/`
// (no shell command, no console paste, no reload). Mirrors scripts/dev-login.mjs's
// Better Auth cookie scheme, but runs in the Worker so a single browser navigation
// authenticates you.
//
// SAFETY: the whole handler is gated on import.meta.env.DEV. `vite build` replaces
// that with `false`, so this branch (and the session-minting code it guards) is
// tree-shaken out of the production Worker bundle (the route then just 404s).
import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import { session, user } from '@/db/schema'
import { APP_BASE } from '@/lib/app-paths'

const COOKIE_NAME = 'better-auth.session_token'
const TTL = 60 * 60 * 24 * 7 // 7 days, matches Better Auth's default.

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// better-call signCookieValue: encodeURIComponent(`${token}.${base64(HMAC-SHA256(secret, token))}`).
async function signCookie(secret: string, token: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token))
  return encodeURIComponent(`${token}.${btoa(String.fromCharCode(...new Uint8Array(sig)))}`)
}

async function handle(request: Request): Promise<Response> {
  if (!import.meta.env.DEV) return new Response('Not found', { status: 404 })

  const db = getDb()
  const emailArg = new URL(request.url).searchParams.get('email')
  const users = await db.select({ id: user.id, email: user.email }).from(user)
  if (!users.length) {
    return new Response('No users in local D1. Run `pnpm db:pull` first.', { status: 400 })
  }
  const target = emailArg
    ? users.find((u) => u.email.toLowerCase() === emailArg.toLowerCase())
    : users.length === 1
      ? users[0]
      : null
  if (!target) {
    return new Response(
      emailArg
        ? `No local user "${emailArg}". Have: ${users.map((u) => u.email).join(', ')}`
        : `Multiple users: add ?email=. Have: ${users.map((u) => u.email).join(', ')}`,
      { status: 400 },
    )
  }

  // Insert a fresh session, then sign its cookie exactly like dev-login.mjs.
  // `session` timestamps are Drizzle `mode: 'timestamp'` (epoch seconds); passing
  // Date objects lets Drizzle do the conversion.
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const now = new Date()
  await db.insert(session).values({
    id: hex(crypto.getRandomValues(new Uint8Array(16))),
    token,
    userId: target.id,
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + TTL * 1000),
    ipAddress: null,
    userAgent: 'dev-login',
  })

  const cookieValue = await signCookie(env.BETTER_AUTH_SECRET, token)
  const cookie = `${COOKIE_NAME}=${cookieValue}; Path=/; Max-Age=${TTL}; HttpOnly; SameSite=Lax`
  return new Response(null, { status: 302, headers: { location: APP_BASE, 'set-cookie': cookie } })
}

export const Route = createFileRoute('/api/dev-login')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handle(request),
    },
  },
})
