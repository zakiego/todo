// A small client for another MCP server over Streamable HTTP (the transport
// remote servers speak), enough to list a server's tools and call one. Each
// use opens its own session: initialize, the initialized notification, then the
// request. A server may answer a POST with plain JSON or with an event stream
// carrying the reply, and both are read. `fetch` is passed in so tests can
// stand in for the server.

const PROTOCOL_VERSION = '2025-06-18'
const CLIENT_INFO = { name: 'todo', version: '1.0.0' }
const TIMEOUT_MS = 30_000
// A server that pages its tool list forever still stops somewhere.
const MAX_PAGES = 10

export type Fetch = typeof fetch

/** Why another server couldn't be used, in words a person can act on. */
export class McpClientError extends Error {
  readonly kind: 'auth' | 'unreachable' | 'protocol'
  constructor(kind: McpClientError['kind'], message: string) {
    super(message)
    this.kind = kind
  }
}

export interface RemoteToolInfo {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface RemoteToolResult {
  /** The result as text: its text parts, with a note for anything else. */
  text: string
  isError: boolean
}

interface Endpoint {
  url: string
  token?: string | null
  fetch?: Fetch
  signal?: AbortSignal
}

interface RpcMessage {
  jsonrpc: '2.0'
  id?: number | string | null
  result?: unknown
  error?: { code: number; message: string }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})

/** Each event's data lines, joined, as one JSON message (null for a keep-alive or a stray line). */
function eventMessage(event: string): Obj | null {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n')
  if (!data) return null
  try {
    return obj(JSON.parse(data))
  } catch {
    return null
  }
}

/**
 * The reply with this id out of an event stream, read as it arrives: a server
 * may keep the stream open after it answers, so it stops at the reply.
 */
async function readStream(res: Response, id: number): Promise<Obj | undefined> {
  const reader = res.body?.getReader()
  if (!reader) return undefined
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : (events.pop() ?? '')
      for (const event of events) {
        const message = eventMessage(event)
        if (message?.id === id) return message
      }
      if (done) return undefined
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

/** The JSON-RPC message with this id, out of a JSON body or an event stream. */
async function readReply(res: Response, id: number, timeout: AbortSignal, caller?: AbortSignal): Promise<RpcMessage> {
  let reply: Obj | undefined
  try {
    if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
      reply = await readStream(res, id)
    } else {
      const text = await res.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new McpClientError('protocol', "The server's answer wasn't JSON. Is this an MCP endpoint?")
      }
      reply = (Array.isArray(parsed) ? parsed : [parsed]).map(obj).find((m) => m.id === id)
    }
  } catch (err) {
    if (err instanceof McpClientError || caller?.aborted) throw err
    // The body broke off, or the server took too long to finish it.
    throw new McpClientError(
      'unreachable',
      timeout.aborted ? 'The server took too long to answer.' : 'The connection to the server dropped.',
    )
  }
  if (!reply) throw new McpClientError('protocol', "The server didn't answer the request.")
  return reply as unknown as RpcMessage
}

/** One session with a server: what `initialize` set up. */
class Session {
  private nextId = 1
  private sessionId: string | null = null
  // Set once initialize answers: every later request names the version agreed.
  private version: string | null = null

  private readonly ep: Endpoint

  constructor(ep: Endpoint) {
    this.ep = ep
  }

  private async post(body: Obj): Promise<{ res: Response; timeout: AbortSignal }> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    }
    if (this.ep.token) headers.authorization = `Bearer ${this.ep.token}`
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId
    if (this.version) headers['mcp-protocol-version'] = this.version
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const signal = this.ep.signal ? AbortSignal.any([this.ep.signal, timeout]) : timeout
    let res: Response
    try {
      // A redirect could carry the token to another host, so it isn't followed.
      res = await (this.ep.fetch ?? fetch)(this.ep.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
        redirect: 'manual',
      })
    } catch (err) {
      if (timeout.aborted) throw new McpClientError('unreachable', 'The server took too long to answer.')
      if (this.ep.signal?.aborted) throw err
      throw new McpClientError('unreachable', "Couldn't reach the server. Check the URL.")
    }
    if (res.status >= 300 && res.status < 400) {
      throw new McpClientError('protocol', 'The server redirects. Use the URL it ends up at.')
    }
    if (res.status === 401 || res.status === 403) {
      throw new McpClientError('auth', this.ep.token ? 'The server turned the token down.' : 'The server needs a token.')
    }
    if (res.status === 404 || res.status === 405) {
      throw new McpClientError('protocol', 'No MCP endpoint at that URL. It needs Streamable HTTP, not SSE.')
    }
    if (!res.ok && res.status !== 202) {
      throw new McpClientError('unreachable', `The server answered ${res.status}.`)
    }
    return { res, timeout }
  }

  async request(method: string, params: Obj = {}): Promise<unknown> {
    const id = this.nextId++
    const { res, timeout } = await this.post({ jsonrpc: '2.0', id, method, params })
    const reply = await readReply(res, id, timeout, this.ep.signal)
    if (reply.error) throw new McpClientError('protocol', reply.error.message || `The server failed ${method}.`)
    return reply.result
  }

  async open(): Promise<void> {
    const id = this.nextId++
    const { res, timeout } = await this.post({
      jsonrpc: '2.0',
      id,
      method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
    })
    this.sessionId = res.headers.get('mcp-session-id')
    const reply = await readReply(res, id, timeout, this.ep.signal)
    if (reply.error) throw new McpClientError('protocol', reply.error.message || "The server wouldn't start a session.")
    const version = obj(reply.result).protocolVersion
    this.version = typeof version === 'string' ? version : PROTOCOL_VERSION
    const done = await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    await done.res.body?.cancel()
  }
}

async function session(ep: Endpoint): Promise<Session> {
  const s = new Session(ep)
  await s.open()
  return s
}

/** Every tool the server offers. */
export async function listRemoteTools(ep: Endpoint): Promise<RemoteToolInfo[]> {
  const s = await session(ep)
  const tools: RemoteToolInfo[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = obj(await s.request('tools/list', cursor ? { cursor } : {}))
    for (const t of Array.isArray(result.tools) ? result.tools : []) {
      const tool = obj(t)
      if (typeof tool.name !== 'string' || !tool.name) continue
      tools.push({
        name: tool.name,
        ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
        ...(tool.inputSchema && typeof tool.inputSchema === 'object' ? { inputSchema: obj(tool.inputSchema) } : {}),
      })
    }
    cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined
    if (!cursor) break
  }
  return tools
}

/** Run one of the server's tools. */
export async function callRemoteTool(ep: Endpoint, name: string, args: unknown): Promise<RemoteToolResult> {
  const s = await session(ep)
  const result = obj(await s.request('tools/call', { name, arguments: obj(args) }))
  const parts = Array.isArray(result.content) ? result.content.map(obj) : []
  const texts = parts.map((p) => (p.type === 'text' && typeof p.text === 'string' ? p.text : `[${String(p.type ?? 'content')} left out]`))
  // A tool that only returns structured content still says something.
  if (!texts.length && result.structuredContent !== undefined) texts.push(JSON.stringify(result.structuredContent))
  return { text: texts.join('\n\n') || '(no output)', isError: result.isError === true }
}
