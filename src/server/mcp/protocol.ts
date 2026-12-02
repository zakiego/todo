// What the MCP endpoint needs to tell the two protocol eras apart.
//
// Legacy clients (spec 2025-11-25 and earlier: mcporter, Claude Code, the
// claude.ai connector today) open with `initialize`. Modern clients (spec
// 2026-07-28) skip the handshake and put the protocol version and their
// capabilities in every request's `params._meta`, mirror the method and tool
// name into HTTP headers, and expect `resultType` on every result.
// https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning

export const MODERN_PROTOCOL_VERSION = '2026-07-28'
export const MODERN_PROTOCOL_VERSIONS: readonly string[] = [MODERN_PROTOCOL_VERSION]
const LEGACY_PROTOCOL_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
// Everything this endpoint serves, newest first: `server/discover` and the
// unsupported-version error both list it.
export const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [...MODERN_PROTOCOL_VERSIONS, ...LEGACY_PROTOCOL_VERSIONS]

export const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion'
export const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo'

// Error codes the 2026-07-28 spec reserves for itself.
export const HEADER_MISMATCH = -32020
export const UNSUPPORTED_PROTOCOL_VERSION = -32022
export const METHOD_NOT_FOUND = -32601

// How long a modern client may cache `server/discover` and `tools/list`. Both
// only change with a deploy, and neither depends on who is asking.
export const LIST_TTL_MS = 5 * 60 * 1000

interface RpcMessage {
  id?: unknown
  method?: unknown
  params?: { name?: unknown; _meta?: Record<string, unknown> } | null
}

/**
 * The protocol version a modern request claims in `params._meta`, or
 * undefined for a legacy request (which carries none).
 */
export function claimedVersion(message: unknown): string | undefined {
  if (!message || typeof message !== 'object') return undefined
  const meta = (message as RpcMessage).params?._meta
  const version = meta && typeof meta === 'object' ? meta[META_PROTOCOL_VERSION] : undefined
  return typeof version === 'string' ? version : undefined
}

export function isModernMessage(message: unknown): boolean {
  return claimedVersion(message) !== undefined
}

// `Mcp-Name` (and `Mcp-Param-*`) values that aren't plain header-safe ASCII
// arrive as `=?base64?...?=` around the UTF-8 bytes.
export function decodeHeaderValue(value: string): string {
  const match = /^=\?base64\?(.*)\?=$/.exec(value)
  if (!match) return value
  try {
    const bytes = Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // An undecodable value can't match any body value.
    return '\u0000invalid'
  }
}

/**
 * Check that the headers a modern Streamable HTTP request mirrors from its
 * body (`MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` for tools/call)
 * are present and agree with it. Returns what's wrong, or null when they match.
 * Notifications have no header rules in this revision, so they pass.
 */
export function headerMismatch(headers: Headers, message: unknown): string | null {
  const msg = message as RpcMessage
  if (!('id' in msg)) return null

  const version = claimedVersion(message)
  const versionHeader = headers.get('mcp-protocol-version')
  if (versionHeader === null) return 'Header mismatch: MCP-Protocol-Version header is missing'
  if (versionHeader !== version) {
    return `Header mismatch: MCP-Protocol-Version header value '${versionHeader}' does not match body value '${version}'`
  }

  const methodHeader = headers.get('mcp-method')
  if (methodHeader === null) return 'Header mismatch: Mcp-Method header is missing'
  if (methodHeader !== msg.method) {
    return `Header mismatch: Mcp-Method header value '${methodHeader}' does not match body value '${String(msg.method)}'`
  }

  if (msg.method === 'tools/call') {
    const nameHeader = headers.get('mcp-name')
    if (nameHeader === null) return 'Header mismatch: Mcp-Name header is missing'
    const name = msg.params?.name
    if (decodeHeaderValue(nameHeader) !== name) {
      return `Header mismatch: Mcp-Name header value '${nameHeader}' does not match body value '${String(name)}'`
    }
  }
  return null
}

/**
 * The HTTP status a modern response goes out with: the spec pins 400 to the
 * version and header errors and 404 to an unknown method, so a dual-era client
 * can tell a modern server from a legacy one.
 */
export function modernHttpStatus(errorCode: number | undefined): number {
  if (errorCode === UNSUPPORTED_PROTOCOL_VERSION || errorCode === HEADER_MISMATCH) return 400
  if (errorCode === METHOD_NOT_FOUND) return 404
  return 200
}
