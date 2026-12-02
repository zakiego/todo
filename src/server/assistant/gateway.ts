// The client for the AI gateway at GATEWAY_URL. It runs Claude through the
// Agent SDK under the key in GATEWAY_KEY and does the model's whole loop
// itself: one POST /v1/chat is one turn, however many tool calls it takes.
//
// The app's tools go along as client tools. When the model calls one, the
// stream sends `tool-input-available` and the gateway waits (holding one of
// its few shared slots) until the Worker runs the tool and POSTs the result to
// /v1/tool-result, while the stream stays open. The reply streams back as an
// AI SDK UI message stream: one JSON chunk per `data:` line.

/**
 * How many tools one request may carry. The gateway turns a longer list away
 * with a 400 (its MAX_CLIENT_TOOLS), so keep the two the same.
 */
export const MAX_GATEWAY_TOOLS = 128

/** A tool as the gateway takes it: a JSON Schema with type: object. */
export interface GatewayTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export type GatewayPart =
  | { type: 'text'; text: string }
  | { type: 'dynamic-tool'; toolCallId: string; toolName: string; state: 'input-available'; input: unknown }

/** A UI message. The gateway reads its text parts, and a tool part's name. */
export interface GatewayMessage {
  id: string
  role: 'user' | 'assistant'
  parts: GatewayPart[]
}

export interface GatewayRequest {
  /** The chat's id: the gateway resumes its session when the history only grew by one message. */
  id: string
  messages: GatewayMessage[]
  /** Appended to the gateway project's own prompt. */
  system: string
  tools: GatewayTool[]
  model: string
  /** Left off by the gateway for a model that takes none (Haiku). */
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
}

/** One chunk of the stream. Only the fields the turn reads are typed. */
export type GatewayChunk =
  | { type: 'text-start'; id: string }
  | { type: 'text-delta'; id: string; delta: string }
  | { type: 'tool-input-available'; toolCallId: string; toolName: string; input: unknown }
  | { type: 'error'; errorText: string }
  | { type: 'finish' }
  | { type: string; [key: string]: unknown }

/** What a tool call answers: its result, or what went wrong. */
export type ToolAnswer = { output: string } | { error: string }

/** One turn on the gateway: its stream, and the way to answer the tool calls it makes. */
export interface GatewayTurn {
  chunks: AsyncIterable<GatewayChunk>
  answer(toolCallId: string, answer: ToolAnswer): Promise<void>
}

export type ChatModel = (request: GatewayRequest, signal: AbortSignal) => GatewayTurn

/** Why a call to the gateway failed, in the words describeError picks from. */
export type GatewayFailure = 'auth' | 'offline' | 'busy' | 'unreachable' | 'rejected' | 'failed'

export class GatewayError extends Error {
  constructor(
    readonly kind: GatewayFailure,
    message: string,
  ) {
    super(message)
    this.name = 'GatewayError'
  }
}

/** A failed response as a GatewayError. A gateway behind a tunnel can answer with a web page when its host is down. */
export async function errorFromResponse(res: Response): Promise<GatewayError> {
  if ((res.headers.get('content-type') ?? '').includes('text/html')) {
    return new GatewayError('offline', 'The gateway is offline (the tunnel answered with a web page)')
  }
  let message = `The gateway answered ${res.status}`
  try {
    const body = (await res.json()) as { error?: { message?: string } }
    if (body.error?.message) message = body.error.message
  } catch {
    // Not JSON: keep the status line.
  }
  const kind: GatewayFailure =
    res.status === 401 || res.status === 403
      ? 'auth'
      : res.status === 429
        ? 'busy'
        : res.status === 400
          ? 'rejected'
          : res.status === 502 || res.status === 503 || res.status === 504
            ? 'offline'
            : 'failed'
  return new GatewayError(kind, message)
}

/** The chunks of a UI message stream, as they arrive. */
export async function* readChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<GatewayChunk> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader()
  let buffer = ''
  const parse = (line: string): GatewayChunk | null => {
    if (!line.startsWith('data:')) return null
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return null
    return JSON.parse(data) as GatewayChunk
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const chunk = parse(line)
        if (chunk) yield chunk
      }
    }
    const last = parse(buffer)
    if (last) yield last
  } finally {
    reader.releaseLock()
  }
}

export function gatewayModel(baseUrl: string, key: string): ChatModel {
  const call = async (path: string, body: unknown, signal?: AbortSignal) => {
    try {
      return await fetch(new URL(path, baseUrl), {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
    } catch (err) {
      if (signal?.aborted) throw err
      throw new GatewayError('unreachable', `The gateway is unreachable: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return (request, signal) => ({
    chunks: (async function* () {
      const res = await call('/v1/chat', request, signal)
      if (!res.ok || !res.body) throw await errorFromResponse(res)
      yield* readChunks(res.body)
    })(),
    async answer(toolCallId, answer) {
      // A 404 means the gateway stopped waiting for this call (it timed out or
      // the turn ended), and the stream says so on its own.
      const res = await call('/v1/tool-result', { toolCallId, ...answer })
      if (!res.ok && res.status !== 404) throw await errorFromResponse(res)
    },
  })
}
