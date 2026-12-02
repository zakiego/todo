// Other MCP servers the user connected in Settings, whose tools the assistant
// may call beside Todo's own. A server is a URL and an optional bearer token
// (sealed, see secret-box.ts). Its tool list is fetched when it's added or
// refreshed and kept on the row, so a chat turn reads it from the database
// instead of asking every server. A tool goes to the model as
// `<slug>__<tool>`: Todo's own tool names never hold `__`, so the two can't
// collide, and the gateway's name rule (1 to 64 letters, digits, _ or -) holds.
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { mcpServers, type McpRemoteTool, type McpServerRow } from '@/db/schema'
import { normalizeUrl } from '@/lib/links'
import { callRemoteTool, listRemoteTools, McpClientError, type Fetch, type RemoteToolInfo } from '../mcp-client'
import { open, seal } from '../secret-box'

export const SERVER_NAME_MAX = 40
const SLUG_MAX = 20
const TOOL_NAME_MAX = 64
const DESCRIPTION_MAX = 2000
// Every tool goes along with every chat turn, so a huge server can't swamp it.
export const SERVER_TOOLS_MAX = 100

export const mcpServerInput = z.object({
  name: z.string().trim().min(1, 'Give it a name.').max(SERVER_NAME_MAX),
  url: z.string().trim().min(1, 'Add its URL.').max(2000),
  token: z.string().trim().max(4000).optional(),
})
export type McpServerInput = z.input<typeof mcpServerInput>

/** A server as Settings shows it: never its token. */
export interface McpServer {
  id: string
  name: string
  url: string
  hasToken: boolean
  enabled: boolean
  tools: string[]
}

const toPublic = (row: McpServerRow): McpServer => ({
  id: row.id,
  name: row.name,
  url: row.url,
  hasToken: !!row.token,
  enabled: row.enabled,
  tools: row.tools.map((t) => t.name),
})

/** "GitHub (work)" becomes "github-work": the start of each of its tools' names. */
export function serverSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '')
  return slug || 'mcp'
}

/**
 * The URL a server is reached at: https, or in development http on this
 * machine, for a server running next to `pnpm dev`.
 */
export function serverUrl(raw: string, dev = import.meta.env.DEV): string {
  const url = normalizeUrl(raw)
  if (!url) throw new McpClientError('protocol', "That isn't a URL.")
  const { protocol, hostname } = new URL(url)
  const local = hostname === 'localhost' || hostname === '127.0.0.1'
  if (local && !dev) throw new McpClientError('protocol', 'Use a server on the internet.')
  if (protocol !== 'https:' && !local) throw new McpClientError('protocol', 'Use an https URL.')
  return url
}

/** Each tool with the name the model calls it by, unique and inside the gateway's limit. */
export function exposeTools(slug: string, tools: RemoteToolInfo[]): McpRemoteTool[] {
  const taken = new Set<string>()
  return tools.slice(0, SERVER_TOOLS_MAX).map((t) => {
    const base = `${slug}__${t.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(0, TOOL_NAME_MAX)
    let exposed = base
    for (let n = 2; taken.has(exposed); n++) exposed = `${base.slice(0, TOOL_NAME_MAX - String(n).length - 1)}_${n}`
    taken.add(exposed)
    const description = (t.description ?? '').trim()
    return {
      name: t.name,
      exposed,
      description: description.length > DESCRIPTION_MAX ? `${description.slice(0, DESCRIPTION_MAX - 1)}…` : description,
      inputSchema: t.inputSchema ?? { type: 'object' },
    }
  })
}

async function uniqueSlug(db: DB, userId: string, name: string, except?: string): Promise<string> {
  const rows = await db.select({ id: mcpServers.id, slug: mcpServers.slug }).from(mcpServers).where(eq(mcpServers.userId, userId))
  const taken = new Set(rows.filter((r) => r.id !== except).map((r) => r.slug))
  const base = serverSlug(name)
  let slug = base
  for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, SLUG_MAX - String(n).length - 1)}-${n}`
  return slug
}

async function findRow(db: DB, userId: string, id: string): Promise<McpServerRow> {
  const [row] = await db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.userId, userId)))
    .limit(1)
  if (!row) throw new McpClientError('protocol', 'That server is gone.')
  return row
}

async function tokenOf(secret: string, row: McpServerRow): Promise<string | null> {
  if (!row.token) return null
  const token = await open(secret, row.token)
  if (token === null) throw new McpClientError('auth', 'Its token no longer opens. Remove it and add it again.')
  return token
}

export async function listServers(db: DB, userId: string): Promise<McpServer[]> {
  const rows = await db.select().from(mcpServers).where(eq(mcpServers.userId, userId)).orderBy(asc(mcpServers.createdAt))
  return rows.map(toPublic)
}

/** Connect to a server, list its tools, and keep it. Nothing is kept when it can't be reached. */
export async function addServer(
  db: DB,
  userId: string,
  secret: string,
  raw: McpServerInput,
  fetchImpl?: Fetch,
): Promise<McpServer> {
  const input = mcpServerInput.parse(raw)
  const url = serverUrl(input.url)
  const token = input.token || null
  const tools = await listRemoteTools({ url, token, fetch: fetchImpl })
  const slug = await uniqueSlug(db, userId, input.name)
  const now = new Date()
  const [row] = await db
    .insert(mcpServers)
    .values({
      id: `mcp_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
      userId,
      name: input.name,
      slug,
      url,
      token: token ? await seal(secret, token) : null,
      enabled: true,
      tools: exposeTools(slug, tools),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
  return toPublic(row)
}

/** List the server's tools again, for when it gained or dropped some. */
export async function refreshServer(
  db: DB,
  userId: string,
  secret: string,
  id: string,
  fetchImpl?: Fetch,
): Promise<McpServer> {
  const row = await findRow(db, userId, id)
  const tools = await listRemoteTools({ url: row.url, token: await tokenOf(secret, row), fetch: fetchImpl })
  const [next] = await db
    .update(mcpServers)
    .set({ tools: exposeTools(row.slug, tools), updatedAt: new Date() })
    .where(and(eq(mcpServers.id, id), eq(mcpServers.userId, userId)))
    .returning()
  if (!next) throw new McpClientError('protocol', 'That server is gone.')
  return toPublic(next)
}

export async function setServerEnabled(db: DB, userId: string, id: string, enabled: boolean): Promise<McpServer> {
  const [row] = await db
    .update(mcpServers)
    .set({ enabled, updatedAt: new Date() })
    .where(and(eq(mcpServers.id, id), eq(mcpServers.userId, userId)))
    .returning()
  if (!row) throw new McpClientError('protocol', 'That server is gone.')
  return toPublic(row)
}

export async function removeServer(db: DB, userId: string, id: string): Promise<{ id: string }> {
  await db.delete(mcpServers).where(and(eq(mcpServers.id, id), eq(mcpServers.userId, userId)))
  return { id }
}

/** One of another server's tools, as the assistant sees it. */
export interface ExternalTool extends McpRemoteTool {
  serverName: string
}

/** The tools of every server that's switched on, and the way to run one. */
export interface ExternalTools {
  tools: ExternalTool[]
  run: (exposed: string, input: unknown, signal?: AbortSignal) => Promise<{ ok: boolean; text: string }>
}

export async function externalTools(db: DB, userId: string, secret: string, fetchImpl?: Fetch): Promise<ExternalTools> {
  const rows = await db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userId, userId), eq(mcpServers.enabled, true)))
    .orderBy(asc(mcpServers.createdAt))
  const byName = new Map<string, { row: McpServerRow; tool: McpRemoteTool }>()
  const tools: ExternalTool[] = []
  for (const row of rows) {
    for (const tool of row.tools) {
      if (byName.has(tool.exposed)) continue
      byName.set(tool.exposed, { row, tool })
      tools.push({ ...tool, serverName: row.name })
    }
  }
  return {
    tools,
    async run(exposed, input, signal) {
      const hit = byName.get(exposed)
      if (!hit) return { ok: false, text: `Unknown tool: ${exposed}` }
      try {
        const token = await tokenOf(secret, hit.row)
        const out = await callRemoteTool({ url: hit.row.url, token, fetch: fetchImpl, signal }, hit.tool.name, input)
        return { ok: !out.isError, text: out.text }
      } catch (err) {
        if (err instanceof McpClientError) return { ok: false, text: `${hit.row.name}: ${err.message}` }
        throw err
      }
    },
  }
}
