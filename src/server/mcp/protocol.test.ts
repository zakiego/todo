// The endpoint serves both MCP protocol eras: a legacy client's initialize
// handshake, and a 2026-07-28 client that puts its version in every request's
// `_meta` and mirrors the method and tool name into HTTP headers.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '@/db'
import { createProject } from '../services/projects'
import { freshDb } from '../services/test-db'
import { HEADER_MISMATCH, UNSUPPORTED_PROTOCOL_VERSION, decodeHeaderValue, headerMismatch, modernHttpStatus } from './protocol'
import { dispatch } from './server'

const USER = 'user_test'
const ORIGIN = 'https://todo.example'
let db: DB
beforeEach(() => {
  db = freshDb()
})
const ctx = () => ({ db, userId: USER, d1: undefined as never })

const modernMeta = (version = '2026-07-28') => ({
  'io.modelcontextprotocol/protocolVersion': version,
  'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
})

type Result = Record<string, unknown>

describe('legacy clients (initialize handshake)', () => {
  it('initializes, then lists and calls tools without resultType', async () => {
    const init = await dispatch(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcporter', version: '1' } } },
      ctx(),
      ORIGIN,
    )
    const initResult = init!.result as Result
    expect(initResult.protocolVersion).toBe('2025-06-18')
    expect(initResult.serverInfo).toMatchObject({ name: 'todo-mcp' })
    expect(initResult.capabilities).toEqual({ tools: { listChanged: false } })

    expect(await dispatch({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx(), ORIGIN)).toBeNull()

    const list = await dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx(), ORIGIN)
    const listResult = list!.result as Result
    expect((listResult.tools as unknown[]).length).toBeGreaterThan(0)
    expect(listResult).not.toHaveProperty('resultType')
    expect(listResult).not.toHaveProperty('ttlMs')

    await createProject(db, USER, { name: 'Work' })
    const call = await dispatch({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }, ctx(), ORIGIN)
    const callResult = call!.result as { content: { text: string }[] }
    expect(callResult).not.toHaveProperty('resultType')
    expect(callResult.content[0].text).toContain('Work')
  })

  it('still answers ping', async () => {
    expect(await dispatch({ jsonrpc: '2.0', id: 1, method: 'ping' }, ctx(), ORIGIN)).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
  })
})

describe('2026-07-28 clients (per-request _meta)', () => {
  it('discovers the server without a handshake', async () => {
    const res = await dispatch({ jsonrpc: '2.0', id: 'd1', method: 'server/discover', params: { _meta: modernMeta() } }, ctx(), ORIGIN)
    const result = res!.result as Result
    expect(result.resultType).toBe('complete')
    expect(result.supportedVersions).toEqual(expect.arrayContaining(['2026-07-28', '2025-11-25', '2025-06-18']))
    expect(result.capabilities).toEqual({ tools: {} })
    expect(typeof result.instructions).toBe('string')
    expect(result.ttlMs).toBeGreaterThan(0)
    expect(result.cacheScope).toBe('public')
    expect((result._meta as Result)['io.modelcontextprotocol/serverInfo']).toMatchObject({ name: 'todo-mcp', version: '1.0.0' })
  })

  it('lists the same tools as legacy clients get, with cache hints', async () => {
    const legacy = await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx(), ORIGIN)
    const modern = await dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: modernMeta() } }, ctx(), ORIGIN)
    const result = modern!.result as Result
    expect(result.tools).toEqual((legacy!.result as Result).tools)
    expect(result.resultType).toBe('complete')
    expect(result.ttlMs).toBeGreaterThan(0)
    expect(result.cacheScope).toBe('public')
  })

  it('calls a tool and returns the same content with resultType', async () => {
    await createProject(db, USER, { name: 'Work' })
    const legacy = await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }, ctx(), ORIGIN)
    const modern = await dispatch(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_projects', arguments: {}, _meta: modernMeta() } },
      ctx(),
      ORIGIN,
    )
    const result = modern!.result as Result
    expect(result.resultType).toBe('complete')
    expect(result.content).toEqual((legacy!.result as Result).content)
  })

  it('reports a tool failure as an isError result, not a protocol error', async () => {
    const res = await dispatch(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nope', arguments: {}, _meta: modernMeta() } },
      ctx(),
      ORIGIN,
    )
    expect(res!.result).toMatchObject({ isError: true, resultType: 'complete' })
  })

  it('rejects a version it does not speak, listing the ones it does', async () => {
    const res = await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: modernMeta('1900-01-01') } }, ctx(), ORIGIN)
    expect(res!.error).toMatchObject({ code: UNSUPPORTED_PROTOCOL_VERSION, data: { requested: '1900-01-01' } })
    expect((res!.error!.data as { supported: string[] }).supported).toContain('2026-07-28')
    expect(modernHttpStatus(res!.error!.code)).toBe(400)
  })

  it('does not know initialize or ping', async () => {
    const res = await dispatch({ jsonrpc: '2.0', id: 1, method: 'ping', params: { _meta: modernMeta() } }, ctx(), ORIGIN)
    expect(res!.error!.code).toBe(-32601)
    expect(modernHttpStatus(res!.error!.code)).toBe(404)
  })
})

describe('headerMismatch', () => {
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {}, _meta: modernMeta() } }
  const headers = (h: Record<string, string>) => new Headers(h)

  it('passes when every mirrored header matches the body', () => {
    expect(headerMismatch(headers({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'list_projects' }), call)).toBeNull()
  })

  it('accepts a Base64-encoded Mcp-Name', () => {
    const encoded = `=?base64?${btoa('list_projects')}?=`
    expect(decodeHeaderValue(encoded)).toBe('list_projects')
    expect(headerMismatch(headers({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': encoded }), call)).toBeNull()
  })

  it('flags a missing or mismatched header', () => {
    expect(headerMismatch(headers({ 'Mcp-Method': 'tools/call', 'Mcp-Name': 'list_projects' }), call)).toMatch(/MCP-Protocol-Version/)
    expect(headerMismatch(headers({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list', 'Mcp-Name': 'list_projects' }), call)).toMatch(/Mcp-Method/)
    expect(headerMismatch(headers({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call' }), call)).toMatch(/Mcp-Name/)
    expect(headerMismatch(headers({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'delete_task' }), call)).toMatch(/Mcp-Name/)
    expect(modernHttpStatus(HEADER_MISMATCH)).toBe(400)
  })

  it('needs no Mcp-Name outside tools/call', () => {
    const list = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: modernMeta() } }
    expect(headerMismatch(headers({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' }), list)).toBeNull()
  })
})
