// Server functions for the countdown Timer: thin wrappers that authenticate
// the request and delegate to the services layer.
import { createServerFn } from '@tanstack/react-start'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/timers'

export const fetchTimer = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.getTimer(getDb(), userId)
})

export const putTimer = createServerFn({ method: 'POST' })
  .validator(svc.timerPutInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.putTimer(getDb(), userId, data)
  })
