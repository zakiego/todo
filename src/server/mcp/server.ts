// Minimal, stateless MCP server over JSON-RPC 2.0 (Streamable HTTP transport).
// It speaks both protocol eras on one endpoint:
//   - legacy (2025-11-25 and earlier): initialize / ping / tools.list / tools.call,
//     enough for mcporter, Claude Code, and the claude.ai connector;
//   - modern (2026-07-28): server/discover / tools.list / tools.call, with the
//     protocol version in each request's `_meta` and no handshake.
// Each POST is answered with a plain application/json response (no sessions, no SSE).
import { z } from 'zod'
import { TOOLS, TOOLS_BY_NAME, type ToolCtx } from './tools'
import { nameTags } from './tag-names'
import {
  LIST_TTL_MS,
  META_SERVER_INFO,
  METHOD_NOT_FOUND,
  MODERN_PROTOCOL_VERSIONS,
  SUPPORTED_PROTOCOL_VERSIONS,
  UNSUPPORTED_PROTOCOL_VERSION,
  claimedVersion,
} from './protocol'

export const SERVER_INFO = { name: 'todo-mcp', title: 'Todo', version: '1.0.0' } as const
const DEFAULT_PROTOCOL = '2025-06-18'

// Advertised in `initialize` as `serverInfo.icons` (MCP spec `Implementation.icons`),
// so connector UIs (claude.ai / Claude Desktop) show the Todo mark instead of falling
// back to the domain favicon. Served from `public/`, same-origin as the endpoint.
const ICON_SIZES = [192, 512] as const

// Also the domain half of the in-app assistant's system prompt
// (src/server/assistant/prompt.ts).
export const INSTRUCTIONS =
  'Manage your to-do list in Todo. Every operation is scoped to your own account. ' +
  'Tasks have a title, notes, optional dueDate (YYYY-MM-DD) + dueTime (HH:MM), priority ' +
  '(none|low|medium|high), tags, and subtasks, and belong to a project (list) or the Inbox. ' +
  'A tag is universal or belongs to a project, which offers it on its sub-projects too (list_tags); a tag ' +
  "given by name goes to the one in the task's project, then the projects above it, then universal, and a " +
  'name nobody has becomes a new universal tag. ' +
  'When only the week is known, plan the task with dueWeek (any day in that week) instead of ' +
  'inventing a dueDate; a week-level task becomes overdue once its week ends. ' +
  'Projects can nest: a project with a parentId is a sub-project of that project. ' +
  'Tasks nest too, to any depth: a task with a parentId is a sub-task of that task and shares its ' +
  "top-level task's project. " +
  'Two tasks that belong together can be related (add_related): a two-way link with no rules, unlike ' +
  '"blocked by" (add_dependency), where one task waits for another to close. ' +
  'Creating a task or recurring rule requires an explicit projectId (null = Inbox); call ' +
  'list_projects for ids first. Use `agenda` for the overdue + ' +
  'due-today view; its default "today" follows the account timezone (set_timezone; UTC until set). ' +
  'The Focus timer runs Pomodoro countdowns or stopwatch runs, optionally on a task: get_focus reads the ' +
  'one running now, start_focus and focus_action drive it, list_focus_sessions and focus_stats read the ' +
  'history, and update_focus_session / delete_focus_session fix it up. The countdown Timer is separate (one ' +
  'per account, never in the focus stats): get_timer, start_timer, timer_action, and list_timer_runs for its ' +
  'history. Both share two Markdown pads: the scratchpad (get_scratchpad, update_scratchpad), which a session ' +
  'or Timer run takes into its notes when it ends, and the Todo pad (get_todo_pad, update_todo_pad), a list ' +
  'for the next focus session, which moves it onto the scratchpad as it starts. ' +
  'Use the read-only `query` tool for ad-hoc analytics the other tools do not cover.'

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export interface ToolListEntry {
  name: string
  description: string
  inputSchema: unknown
}

let toolListCache: ToolListEntry[] | null = null
export function listTools(): ToolListEntry[] {
  if (!toolListCache) {
    toolListCache = TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: z.toJSONSchema(t.schema, { target: 'draft-2020-12' }),
    }))
  }
  return toolListCache
}

function errMessage(e: unknown): string {
  if (e instanceof z.ZodError) {
    return e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
  }
  return e instanceof Error ? e.message : String(e)
}

function rpcError(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

interface ToolResult {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

export type ToolRun = { ok: true; value: unknown } | { ok: false; error: string }

/**
 * Run a tool for the context's user: its result, or what went wrong in words.
 * The MCP endpoint and the in-app assistant both call tools through here.
 */
export async function runTool(ctx: ToolCtx, name: unknown, args: unknown): Promise<ToolRun> {
  const tool = typeof name === 'string' ? TOOLS_BY_NAME.get(name) : undefined
  if (!tool) return { ok: false, error: `Unknown tool: ${String(name)}` }
  try {
    const result = await tool.handler(ctx, args ?? {})
    // Tag ids come with their names. `query` is left alone: its rows are what
    // the SQL selected.
    return { ok: true, value: tool.name === 'query' ? result : await nameTags(ctx, result) }
  } catch (e) {
    return { ok: false, error: `Error: ${errMessage(e)}` }
  }
}

async function callTool(ctx: ToolCtx, name: unknown, args: unknown): Promise<ToolResult> {
  const run = await runTool(ctx, name, args)
  if (!run.ok) return { content: [{ type: 'text', text: run.error }], isError: true }
  // A tool that returns text (get_playbook's Markdown) goes out as is, not as
  // a JSON string full of escaped newlines.
  const text = typeof run.value === 'string' ? run.value : JSON.stringify(run.value, null, 2)
  return { content: [{ type: 'text', text }] }
}

function serverInfo(origin: string) {
  return {
    ...SERVER_INFO,
    websiteUrl: origin,
    icons: ICON_SIZES.map((s) => ({
      src: `${origin}/icon-${s}.png`,
      mimeType: 'image/png',
      sizes: [`${s}x${s}`],
    })),
  }
}

function handleInitialize(params: unknown, origin: string): unknown {
  const requested = (params as { protocolVersion?: string } | undefined)?.protocolVersion
  return {
    protocolVersion: requested ?? DEFAULT_PROTOCOL,
    capabilities: { tools: { listChanged: false } },
    serverInfo: serverInfo(origin),
    instructions: INSTRUCTIONS,
  }
}

// A 2026-07-28 request: no session, the version rides in `_meta`, and every
// result says `resultType` and who answered. The tools and their output are
// the same ones legacy clients get.
async function dispatchModern(
  msg: { method?: string; params?: unknown },
  id: string | number | null,
  hasId: boolean,
  version: string,
  ctx: ToolCtx,
  origin: string,
): Promise<JsonRpcResponse | null> {
  if (!MODERN_PROTOCOL_VERSIONS.includes(version)) {
    if (!hasId) return null
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: UNSUPPORTED_PROTOCOL_VERSION,
        message: 'Unsupported protocol version',
        data: { supported: SUPPORTED_PROTOCOL_VERSIONS, requested: version },
      },
    }
  }

  const complete = (result: Record<string, unknown>): JsonRpcResponse => ({
    jsonrpc: '2.0',
    id,
    result: { ...result, resultType: 'complete', _meta: { [META_SERVER_INFO]: serverInfo(origin) } },
  })

  switch (msg.method) {
    case 'server/discover':
      return complete({
        supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
        capabilities: { tools: {} },
        instructions: INSTRUCTIONS,
        ttlMs: LIST_TTL_MS,
        cacheScope: 'public',
      })
    case 'tools/list':
      return complete({ tools: listTools(), ttlMs: LIST_TTL_MS, cacheScope: 'public' })
    case 'tools/call': {
      const params = (msg.params ?? {}) as { name?: unknown; arguments?: unknown }
      return complete({ ...(await callTool(ctx, params.name, params.arguments)) })
    }
    default:
      if (!hasId) return null
      return rpcError(id, METHOD_NOT_FOUND, `Method not found: ${msg.method}`)
  }
}

// Handle a single JSON-RPC message. Returns a response for requests, or null for
// notifications (no `id`) which take no reply. `origin` is the request origin,
// used to build absolute icon URLs in the initialize response.
export async function dispatch(message: unknown, ctx: ToolCtx, origin: string): Promise<JsonRpcResponse | null> {
  const msg = (message ?? {}) as { id?: string | number | null; method?: string; params?: unknown }
  const hasId = !!message && typeof message === 'object' && 'id' in (message as object)
  const id = hasId ? (msg.id ?? null) : null
  const method = msg.method
  const version = claimedVersion(message)

  try {
    if (version !== undefined) return await dispatchModern(msg, id, hasId, version, ctx, origin)
    switch (method) {
      case 'initialize':
        return { jsonrpc: '2.0', id, result: handleInitialize(msg.params, origin) }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} }
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: listTools() } }
      case 'tools/call': {
        const params = (msg.params ?? {}) as { name?: unknown; arguments?: unknown }
        return { jsonrpc: '2.0', id, result: await callTool(ctx, params.name, params.arguments) }
      }
      default:
        if (!hasId) return null
        return rpcError(id, -32601, `Method not found: ${method}`)
    }
  } catch (e) {
    if (!hasId) return null
    return rpcError(id, -32603, errMessage(e))
  }
}
