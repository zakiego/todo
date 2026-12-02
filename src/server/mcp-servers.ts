// Server functions for the other MCP servers the assistant may use (Settings →
// MCP servers). The work is in services/mcp-servers.ts.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/mcp-servers'

const idInput = z.object({ id: z.string() })

export const fetchMcpServers = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.listServers(getDb(), userId)
})

export const addMcpServer = createServerFn({ method: 'POST' })
  .validator(svc.mcpServerInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.addServer(getDb(), userId, env.BETTER_AUTH_SECRET, data)
  })

export const refreshMcpServer = createServerFn({ method: 'POST' })
  .validator(idInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.refreshServer(getDb(), userId, env.BETTER_AUTH_SECRET, data.id)
  })

export const setMcpServerEnabled = createServerFn({ method: 'POST' })
  .validator(idInput.extend({ enabled: z.boolean() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setServerEnabled(getDb(), userId, data.id, data.enabled)
  })

export const removeMcpServer = createServerFn({ method: 'POST' })
  .validator(idInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.removeServer(getDb(), userId, data.id)
  })
