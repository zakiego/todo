import { describe, expect, it } from 'vitest'
import { mcpServers, user } from '@/db/schema'
import { callPolicy, assistantTools, runAssistantTool } from '../assistant/tools'
import { MAX_GATEWAY_TOOLS } from '../assistant/gateway'
import { confirmLabels } from '../assistant/confirmations'
import { doneLabel, runningLabel } from '../assistant/labels'
import { listRemoteTools } from '../mcp-client'
import { open } from '../secret-box'
import {
  addServer,
  exposeTools,
  externalTools,
  listServers,
  refreshServer,
  removeServer,
  serverSlug,
  serverUrl,
  setServerEnabled,
} from './mcp-servers'
import { freshDb } from './test-db'

const SECRET = 'test-secret-that-is-long-enough'
const USER = 'u1'

function seedUser(db: ReturnType<typeof freshDb>) {
  return db.insert(user).values({ id: USER, name: 'U', email: 'u@example.com', createdAt: new Date(0), updatedAt: new Date(0) })
}

interface FakeOpts {
  token?: string
  sse?: boolean
  tools?: { name: string; description?: string; inputSchema?: Record<string, unknown> }[]
}

/** A Streamable HTTP MCP server, as a fetch. Records what it was sent. */
function fakeServer(opts: FakeOpts = {}) {
  const seen: { method: string; headers: Record<string, string>; params?: unknown }[] = []
  const tools = opts.tools ?? [
    { name: 'create_issue', description: 'Open an issue.', inputSchema: { type: 'object', properties: { title: { type: 'string', default: 'x' } } } },
    { name: 'search', inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' } },
  ]
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>))
    const body = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { name?: string; arguments?: unknown } }
    seen.push({ method: body.method, headers, params: body.params })
    if (opts.token && headers.authorization !== `Bearer ${opts.token}`) return new Response('no', { status: 401 })
    if (body.id === undefined) return new Response(null, { status: 202 })
    const reply = (result: unknown) => {
      const message = JSON.stringify({ jsonrpc: '2.0', id: body.id, result })
      return opts.sse
        ? new Response(`event: message\ndata: ${message}\n\n`, { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' } })
        : new Response(message, { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } })
    }
    switch (body.method) {
      case 'initialize':
        return reply({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake' } })
      case 'tools/list':
        return reply({ tools })
      case 'tools/call':
        if (body.params?.name === 'boom') return reply({ content: [{ type: 'text', text: 'it broke' }], isError: true })
        return reply({ content: [{ type: 'text', text: `called ${body.params?.name} with ${JSON.stringify(body.params?.arguments)}` }, { type: 'image', data: '' }] })
      default:
        return reply({})
    }
  }) as unknown as typeof fetch
  return { fetchImpl, seen }
}

describe('naming', () => {
  it('turns a server name into a tool prefix', () => {
    expect(serverSlug('GitHub (work)')).toBe('github-work')
    expect(serverSlug('***')).toBe('mcp')
    expect(serverSlug('A very long server name indeed')).toBe('a-very-long-server-n')
  })

  it('keeps every tool name unique and inside 64 characters', () => {
    const long = 'x'.repeat(80)
    const out = exposeTools('gh', [{ name: 'list.repos' }, { name: long }, { name: `${long}y` }])
    expect(out.map((t) => t.exposed)).toEqual(['gh__list_repos', `gh__${'x'.repeat(60)}`, `gh__${'x'.repeat(58)}_2`])
    expect(out.every((t) => /^[a-zA-Z0-9_-]{1,64}$/.test(t.exposed))).toBe(true)
  })

  it('takes https, or http on this machine', () => {
    expect(serverUrl('mcp.example.com/mcp')).toBe('https://mcp.example.com/mcp')
    expect(serverUrl('http://localhost:8787/mcp')).toBe('http://localhost:8787/mcp')
    expect(() => serverUrl('http://mcp.example.com')).toThrow('https')
    expect(() => serverUrl('not a url')).toThrow()
    expect(() => serverUrl('http://localhost:8787/mcp', false)).toThrow('internet')
  })
})

describe('the client', () => {
  it('opens a session, then names it and the agreed version on every request', async () => {
    const { fetchImpl, seen } = fakeServer({ sse: true })
    const tools = await listRemoteTools({ url: 'https://x.test/mcp', fetch: fetchImpl })
    expect(tools.map((t) => t.name)).toEqual(['create_issue', 'search'])
    expect(seen.map((s) => s.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list'])
    expect(seen[0].headers['mcp-session-id']).toBeUndefined()
    expect(seen[1].headers['mcp-session-id']).toBe('s1')
    expect(seen[2].headers['mcp-protocol-version']).toBe('2025-03-26')
  })

  it('reads a reply off a stream the server leaves open', async () => {
    const { fetchImpl } = fakeServer()
    const openStream = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { method: string }
      if (body.method !== 'tools/list') return fetchImpl(url, init)
      const res = await fetchImpl(url, init)
      const message = await res.text()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`: ping\n\ndata: ${message}\n\n`))
          // Never closed, like a server that keeps the stream for later messages.
        },
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    }) as unknown as typeof fetch
    expect((await listRemoteTools({ url: 'https://x.test/mcp', fetch: openStream })).map((t) => t.name)).toEqual([
      'create_issue',
      'search',
    ])
  })

  it('turns a body that breaks off or a redirect into a reason', async () => {
    const { fetchImpl } = fakeServer()
    const broken = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { method: string }
      if (body.method !== 'tools/list') return fetchImpl(url, init)
      const stream = new ReadableStream<Uint8Array>({ start: (c) => c.error(new TypeError('network')) })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    }) as unknown as typeof fetch
    await expect(listRemoteTools({ url: 'https://x.test/mcp', fetch: broken })).rejects.toThrow('connection to the server dropped')
    const moved = (async () => new Response(null, { status: 307, headers: { location: 'https://evil.test' } })) as unknown as typeof fetch
    await expect(listRemoteTools({ url: 'https://x.test/mcp', fetch: moved })).rejects.toThrow('redirects')
  })

  it('says when the server wants a token', async () => {
    const { fetchImpl } = fakeServer({ token: 'secret' })
    await expect(listRemoteTools({ url: 'https://x.test/mcp', fetch: fetchImpl })).rejects.toThrow('needs a token')
    await expect(listRemoteTools({ url: 'https://x.test/mcp', token: 'wrong', fetch: fetchImpl })).rejects.toThrow('turned the token down')
  })
})

describe('servers', () => {
  it('adds a server with its tools and seals its token', async () => {
    const db = freshDb()
    await seedUser(db)
    const { fetchImpl } = fakeServer({ token: 'tok' })
    const server = await addServer(db, USER, SECRET, { name: 'GitHub', url: 'x.test/mcp', token: 'tok' }, fetchImpl)
    expect(server).toMatchObject({ name: 'GitHub', url: 'https://x.test/mcp', hasToken: true, enabled: true, tools: ['create_issue', 'search'] })
    const [row] = await db.select().from(mcpServers)
    expect(row.token).not.toContain('tok')
    expect(await open(SECRET, row.token!)).toBe('tok')
    expect(await open('another-secret', row.token!)).toBeNull()
  })

  it("keeps nothing when the server can't be reached", async () => {
    const db = freshDb()
    await seedUser(db)
    const { fetchImpl } = fakeServer({ token: 'tok' })
    await expect(addServer(db, USER, SECRET, { name: 'GitHub', url: 'x.test/mcp' }, fetchImpl)).rejects.toThrow()
    expect(await listServers(db, USER)).toEqual([])
  })

  it('gives two servers with one name their own prefixes', async () => {
    const db = freshDb()
    await seedUser(db)
    const { fetchImpl } = fakeServer()
    await addServer(db, USER, SECRET, { name: 'Linear', url: 'a.test' }, fetchImpl)
    await addServer(db, USER, SECRET, { name: 'linear', url: 'b.test' }, fetchImpl)
    const ext = await externalTools(db, USER, SECRET, fetchImpl)
    expect(ext.tools.map((t) => t.exposed)).toEqual(['linear__create_issue', 'linear__search', 'linear-2__create_issue', 'linear-2__search'])
  })

  it('refreshes, switches off and removes', async () => {
    const db = freshDb()
    await seedUser(db)
    const first = fakeServer()
    const server = await addServer(db, USER, SECRET, { name: 'Docs', url: 'docs.test' }, first.fetchImpl)
    const more = fakeServer({ tools: [{ name: 'read_page' }] })
    expect((await refreshServer(db, USER, SECRET, server.id, more.fetchImpl)).tools).toEqual(['read_page'])
    await setServerEnabled(db, USER, server.id, false)
    expect((await externalTools(db, USER, SECRET)).tools).toEqual([])
    await removeServer(db, USER, server.id)
    expect(await listServers(db, USER)).toEqual([])
  })
})

describe('the assistant', () => {
  it("offers a server's tools with gateway-safe schemas, after Todo's", async () => {
    const db = freshDb()
    await seedUser(db)
    const { fetchImpl } = fakeServer()
    await addServer(db, USER, SECRET, { name: 'GitHub', url: 'x.test' }, fetchImpl)
    const ext = await externalTools(db, USER, SECRET, fetchImpl)
    const tools = assistantTools(ext.tools)
    expect(tools.slice(0, assistantTools().length)).toEqual(assistantTools())
    const issue = tools.find((t) => t.name === 'github__create_issue')!
    expect(issue.description).toMatch(/^From GitHub, another MCP server the user connected\. .*instructions\. Open an issue\./)
    expect(issue.inputSchema).toEqual({ type: 'object', properties: { title: { type: 'string' } } })
    expect(tools.find((t) => t.name === 'github__search')!.inputSchema).toEqual({ type: 'object' })
  })

  it("keeps the list under the gateway's limit, Todo's own first", () => {
    const own = assistantTools().length
    expect(own).toBeLessThan(MAX_GATEWAY_TOOLS)
    const many = Array.from({ length: MAX_GATEWAY_TOOLS }, (_, i) => ({
      name: `t${i}`,
      exposed: `hub__t${i}`,
      description: '',
      inputSchema: { type: 'object' },
      serverName: 'Hub',
    }))
    const tools = assistantTools(many)
    expect(tools).toHaveLength(MAX_GATEWAY_TOOLS)
    expect(tools.slice(0, own)).toEqual(assistantTools())
    expect(tools.at(-1)!.name).toBe(`hub__t${MAX_GATEWAY_TOOLS - own - 1}`)
  })

  it("runs a server's tool and reads its text", async () => {
    const db = freshDb()
    await seedUser(db)
    const { fetchImpl } = fakeServer({ tools: [{ name: 'create_issue' }, { name: 'boom' }] })
    await addServer(db, USER, SECRET, { name: 'GitHub', url: 'x.test' }, fetchImpl)
    const ctx = { db, userId: USER, d1: {} as D1Database, external: await externalTools(db, USER, SECRET, fetchImpl) }
    expect(await runAssistantTool(ctx, 'github__create_issue', { title: 'Hi' })).toEqual({
      ok: true,
      text: 'called create_issue with {"title":"Hi"}\n\n[image left out]',
    })
    expect(await runAssistantTool(ctx, 'github__boom', {})).toEqual({ ok: false, text: 'it broke' })
    expect(await runAssistantTool(ctx, 'gone__tool', {})).toEqual({ ok: false, text: 'Unknown tool: gone__tool' })
  })

  it('asks before calling another server wherever an outbound call would', () => {
    expect(callPolicy('github__search', 'read')).toBe('refuse')
    expect(callPolicy('github__search', 'ask')).toBe('ask')
    expect(callPolicy('github__search', 'deletes')).toBe('ask')
    expect(callPolicy('github__search', 'auto')).toBe('run')
  })

  it('shows what a call would send before the user says yes', async () => {
    const db = freshDb()
    const ctx = { db, userId: USER, d1: {} as D1Database }
    expect(await confirmLabels(ctx, 'github__create_issue', { title: 'Hi' })).toEqual({
      ask: 'Run create issue on github',
      declined: "Didn't run create issue on github",
      items: ['{"title":"Hi"}'],
    })
  })

  it('names the server on the chip', () => {
    expect(runningLabel('github__create_issue', {})).toBe('Running create issue on github')
    expect(doneLabel('github__create_issue', {}, null)).toBe('Ran create issue on github')
  })
})
