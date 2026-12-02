// Server functions for projects, thin wrappers that authenticate the request
// and delegate to the shared services layer.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/projects'

export const fetchProjects = createServerFn({ method: 'GET' })
  .validator(z.object({ includeArchived: z.boolean().optional() }).optional())
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.listProjects(getDb(), userId, data ?? {})
  })

// Accepts an optional client-generated `id` (from the TanStack DB collection) so
// an optimistic row keeps a stable key; the shared schema stays MCP-clean.
export const createProject = createServerFn({ method: 'POST' })
  .validator(svc.projectInput.extend({ id: z.string().optional() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    const { id, ...input } = data
    return svc.createProject(getDb(), userId, input, id)
  })

export const updateProject = createServerFn({ method: 'POST' })
  .validator(svc.projectUpdateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.updateProject(getDb(), userId, data)
  })

export const deleteProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteProject(getDb(), userId, data.id)
  })

export const reorderProjects = createServerFn({ method: 'POST' })
  .validator(z.object({ orderedIds: z.array(z.string()) }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.reorderProjects(getDb(), userId, data.orderedIds)
  })
