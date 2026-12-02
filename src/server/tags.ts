// Server functions for tags, thin wrappers that authenticate the request and
// delegate to the shared services layer.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/tags'

export const fetchTags = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.listTags(getDb(), userId)
})

// Several at once, each with the id the client gave its optimistic row: a task
// saved with three new tags makes them in one request. Sending the same ones
// again (a retry) returns them as they are.
export const createTags = createServerFn({ method: 'POST' })
  .validator(z.object({ tags: z.array(svc.tagInput.extend({ id: z.string() })).min(1).max(50) }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.createTags(getDb(), userId, data.tags)
  })

export const updateTag = createServerFn({ method: 'POST' })
  .validator(svc.tagUpdateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.updateTag(getDb(), userId, data)
  })

export const deleteTag = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteTag(getDb(), userId, data.id)
  })
