// Server functions for the assistant chat's history: list, open and delete
// conversations. Thin wrappers that authenticate the request and delegate to
// the services layer. Replies themselves stream from /api/chat.
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db'
import type { ChatThreadData, ChatThreadSummary } from '@/lib/chat'
import { isInterrupted, toChatMessages } from './assistant/history'
import { chatEnabled, type ChatEnv } from './assistant/model'
import { requireUserId } from './session'
import * as svc from './services/chat'

export const fetchChatThreads = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ enabled: boolean; threads: ChatThreadSummary[] }> => {
    const userId = await requireUserId()
    const threads = await svc.listThreads(getDb(), userId)
    return {
      enabled: chatEnabled(env as unknown as ChatEnv),
      threads: threads.map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt.getTime() })),
    }
  },
)

export const fetchChatThread = createServerFn({ method: 'GET' })
  .validator(svc.threadIdInput)
  .handler(async ({ data }): Promise<ChatThreadData | null> => {
    const userId = await requireUserId()
    const found = await svc.getThread(getDb(), userId, data.id)
    if (!found) return null
    const { thread, messages } = found
    return {
      id: thread.id,
      title: thread.title,
      updatedAt: thread.updatedAt.getTime(),
      messages: toChatMessages(messages),
      interrupted: isInterrupted(messages),
    }
  })

export const removeChatThread = createServerFn({ method: 'POST' })
  .validator(svc.threadIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteThread(getDb(), userId, data.id)
  })
