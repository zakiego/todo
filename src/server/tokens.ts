// Settings → Personal tokens: list, make and revoke the account's tokens.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/tokens'

export const fetchTokens = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.listTokens(getDb(), userId)
})

export const createToken = createServerFn({ method: 'POST' })
  .validator(svc.tokenInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.createToken(getDb(), userId, data)
  })

export const revokeToken = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.revokeToken(getDb(), userId, data.id)
  })
