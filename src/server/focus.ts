// Server functions for Focus sessions, thin wrappers that authenticate the
// request and delegate to the shared services layer.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/focus'

export const fetchFocusSessions = createServerFn({ method: 'GET' })
  .validator(svc.focusListInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.listFocusSessions(getDb(), userId, data)
  })

export const startFocusSession = createServerFn({ method: 'POST' })
  .validator(svc.focusStartInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.startFocusSession(getDb(), userId, data)
  })

// Pause, resume, end or a break's +5 min, at the moment it was tapped.
export const sendFocusCommand = createServerFn({ method: 'POST' })
  .validator(svc.focusCommandInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.runFocusCommand(getDb(), userId, data)
  })

// A Timer tap that hands the pads on, with the start's push if it starts one.
export const handTimerPads = createServerFn({ method: 'POST' })
  .validator(svc.timerPadsInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.handTimerPads(getDb(), userId, data)
  })

// A focus countdown's end, rung on a page that's on screen, so the cron doesn't
// push it as well.
export const acknowledgeFocusTimeUp = createServerFn({ method: 'POST' })
  .validator(svc.focusTimeUpInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.acknowledgeTimeUp(getDb(), userId, data)
  })

export const updateFocusSession = createServerFn({ method: 'POST' })
  .validator(svc.focusUpdateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.updateFocusSession(getDb(), userId, data)
  })

export const deleteFocusSession = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteFocusSession(getDb(), userId, data.id)
  })
