// Server functions for the Focus screen's scratchpad and its Todo pad, thin
// wrappers that authenticate the request and delegate to the shared services
// layer.
import { createServerFn } from '@tanstack/react-start'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/scratchpad'

export const fetchScratchpad = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.getScratchpad(getDb(), userId)
})

export const saveScratchpad = createServerFn({ method: 'POST' })
  .validator(svc.scratchpadInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setScratchpad(getDb(), userId, data)
  })

export const fetchTodoPad = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.getTodoPad(getDb(), userId)
})

export const saveTodoPad = createServerFn({ method: 'POST' })
  .validator(svc.scratchpadInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setTodoPad(getDb(), userId, data)
  })
