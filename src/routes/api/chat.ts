// The assistant chat's endpoint. POST a ChatRequest (src/lib/chat.ts) and the
// reply streams back as server-sent events, one ChatEvent per `data:` line,
// until the turn ends. DELETE { threadId, requestId } stops that reply. The
// session cookie says who's asking, as it does for the app's server functions,
// or a full personal token for the desktop app; there's no CORS, so no other
// page can call it.
import { createFileRoute } from '@tanstack/react-router'
import { env, waitUntil } from 'cloudflare:workers'
import { z } from 'zod'
import { getDb } from '@/db'
import { getAuth } from '@/lib/auth'
import { extractToken, lookupToken, stampTokenUse } from '@/server/mcp/tokens'
import {
  CHAT_EFFORT_IDS,
  CHAT_MESSAGE_MAX,
  CHAT_MODEL_IDS,
  CHAT_PERMISSION_IDS,
  CHAT_QUOTE_MAX,
  type ChatEvent,
} from '@/lib/chat'
import { describeError, runTurn } from '@/server/assistant/agent'
import { chatModelFor, type ChatEnv } from '@/server/assistant/model'
import * as chatSvc from '@/server/services/chat'
import { externalTools } from '@/server/services/mcp-servers'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const HH_MM = /^\d{2}:\d{2}$/

const chatRequest = z.strictObject({
  threadId: z.string().min(1).max(64),
  requestId: z.string().min(1).max(64),
  text: z.string().max(CHAT_MESSAGE_MAX).optional(),
  approvals: z.record(z.string(), z.boolean()).optional(),
  regenerate: z.boolean().optional(),
  clock: z.strictObject({
    date: z.string().regex(ISO_DATE),
    time: z.string().regex(HH_MM),
    timeZone: z.string().min(1).max(64),
  }),
  screen: z.string().max(300).optional(),
  quote: z
    .strictObject({ source: z.string().min(1).max(200), text: z.string().min(1).max(CHAT_QUOTE_MAX) })
    .optional(),
  model: z.enum(CHAT_MODEL_IDS).optional(),
  effort: z.enum(CHAT_EFFORT_IDS).optional(),
  permission: z.enum(CHAT_PERMISSION_IDS).optional(),
})

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// A comment line this often while Claude thinks or a tool runs keeps proxies
// from closing a quiet stream, and notices sooner that the reader has gone.
const HEARTBEAT_MS = 5000

const signedOut = () => json({ error: 'Sign in again to use the assistant.' }, 401)

// Who's asking: the session, or a full personal token (the desktop app).
async function askerId(request: Request): Promise<string | null> {
  const session = await getAuth().api.getSession({ headers: request.headers })
  if (session) return session.user.id
  const token = await lookupToken(getDb(), extractToken(request))
  if (!token || token.scope !== 'full') return null
  waitUntil(stampTokenUse(getDb(), token.tokenId))
  return token.userId
}

// Stop is a request of its own because a closed connection doesn't always
// reach the Worker (behind the dev server it never does). The turn picks it up
// when it next checks in (runTurn).
async function handleStop(request: Request): Promise<Response> {
  const userId = await askerId(request)
  if (!userId) return signedOut()
  const parsed = chatSvc.stopInput.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return json({ error: 'Bad request' }, 400)
  await chatSvc.requestStop(getDb(), userId, parsed.data.threadId, parsed.data.requestId)
  return new Response(null, { status: 204 })
}

async function handlePost(request: Request): Promise<Response> {
  const userId = await askerId(request)
  if (!userId) return signedOut()
  const model = chatModelFor(env as unknown as ChatEnv)
  if (!model) return json({ error: "The assistant isn't set up: GATEWAY_KEY is missing." }, 503)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Bad request' }, 400)
  }
  const parsed = chatRequest.safeParse(body)
  if (!parsed.success) return json({ error: 'Bad request' }, 400)

  const encoder = new TextEncoder()
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  // Aborts the turn when the reader goes away: the user tapped Stop, or left.
  const stop = new AbortController()
  let reading = true
  const send = (chunk: string) => {
    if (!reading) return
    writer.write(encoder.encode(chunk)).catch(() => {
      reading = false
      stop.abort()
    })
  }
  const emit = (event: ChatEvent) => send(`data: ${JSON.stringify(event)}\n\n`)
  const heartbeat = setInterval(() => send(': ping\n\n'), HEARTBEAT_MS)
  request.signal?.addEventListener('abort', () => stop.abort())

  const turn = runTurn(
    {
      db: getDb(),
      d1: env.DB,
      userId,
      model,
      emit,
      signal: stop.signal,
      externalTools: () => externalTools(getDb(), userId, env.BETTER_AUTH_SECRET),
    },
    parsed.data,
  )
    .catch((err: unknown) => {
      console.error('assistant turn failed', err)
      emit({ type: 'error', message: describeError(err) })
    })
    .finally(() => {
      clearInterval(heartbeat)
      if (reading) writer.close().catch(() => {})
    })
  // What the turn writes must still get stored after the reader has gone.
  waitUntil(turn)

  return new Response(readable, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  })
}

export const Route = createFileRoute('/api/chat')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handlePost(request),
      DELETE: ({ request }: { request: Request }) => handleStop(request),
    },
  },
})
