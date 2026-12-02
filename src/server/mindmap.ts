// Server functions for mindmaps: thin wrappers that authenticate the request
// and delegate to the shared services layer.
import { createServerFn } from '@tanstack/react-start'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/mindmap'

export const fetchMindmaps = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.listMindmaps(getDb(), userId)
})

export const fetchMindmap = createServerFn({ method: 'GET' })
  .validator(svc.mindmapIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.getMindmap(getDb(), userId, data)
  })

export const createMindmap = createServerFn({ method: 'POST' })
  .validator(svc.mindmapCreateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.createMindmap(getDb(), userId, data)
  })

export const saveMindmap = createServerFn({ method: 'POST' })
  .validator(svc.mindmapSaveInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.saveMindmap(getDb(), userId, data)
  })

export const deleteMindmap = createServerFn({ method: 'POST' })
  .validator(svc.mindmapIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteMindmap(getDb(), userId, data)
  })
