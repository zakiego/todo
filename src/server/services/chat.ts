// The assistant's conversations: threads and their stored messages, scoped to
// the user. Messages are the exact ones sent to and received from Claude, in
// order, and only ever appended (or the last reply dropped to write it again),
// so a conversation goes back to the model unchanged (see chatMessages in
// src/db/schema.ts).
import { and, asc, desc, eq, exists, gte, isNull, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import type { DB } from '@/db'
import { runBatch } from '@/db/batch'
import { chatMessages, chatThreads, type ChatMessageRow, type ChatThreadRow } from '@/db/schema'
import type { ChatMessageMeta, ChatStoredBlock } from '@/lib/chat'
import { newId } from '@/lib/id'
import { chunks } from './tasks'

export const threadIdInput = z.object({ id: z.string().min(1).max(64) })

export interface NewChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: ChatStoredBlock[]
  meta?: ChatMessageMeta | null
}

/**
 * The user's threads, most recent first. One whose first message never got
 * stored (it failed on the way) has nothing to show and is left out.
 */
export async function listThreads(db: DB, userId: string, limit = 50): Promise<ChatThreadRow[]> {
  return db
    .select()
    .from(chatThreads)
    .where(
      and(
        eq(chatThreads.userId, userId),
        exists(db.select({ id: chatMessages.id }).from(chatMessages).where(eq(chatMessages.threadId, chatThreads.id))),
      ),
    )
    .orderBy(desc(chatThreads.updatedAt))
    .limit(limit)
}

/** A thread and its messages in order, or null when the user has no such thread. */
export async function getThread(
  db: DB,
  userId: string,
  id: string,
): Promise<{ thread: ChatThreadRow; messages: ChatMessageRow[] } | null> {
  const [[thread], messages] = await Promise.all([
    db
      .select()
      .from(chatThreads)
      .where(and(eq(chatThreads.id, id), eq(chatThreads.userId, userId)))
      .limit(1),
    db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.threadId, id), eq(chatMessages.userId, userId)))
      .orderBy(asc(chatMessages.seq)),
  ])
  return thread ? { thread, messages } : null
}

/**
 * The thread with this id, made now if it's new. The client picks the id, so a
 * conversation has one from its first message. An id that belongs to someone
 * else is refused.
 */
export async function ensureThread(
  db: DB,
  userId: string,
  id: string,
  title: string,
  now = Date.now(),
): Promise<ChatThreadRow> {
  const at = new Date(now)
  await db
    .insert(chatThreads)
    .values({ id, userId, title, createdAt: at, updatedAt: at })
    .onConflictDoNothing({ target: chatThreads.id })
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, id)).limit(1)
  if (!thread || thread.userId !== userId) throw new Error('Chat not found')
  return thread
}

/** Add messages to the end of a thread, from position `seq`, and mark it updated. */
export async function appendMessages(
  db: DB,
  userId: string,
  threadId: string,
  seq: number,
  messages: NewChatMessage[],
  now = Date.now(),
): Promise<ChatMessageRow[]> {
  if (!messages.length) return []
  const at = new Date(now)
  const rows: ChatMessageRow[] = messages.map((m, i) => ({
    id: newId('msg'),
    threadId,
    userId,
    seq: seq + i,
    role: m.role,
    content: m.content,
    meta: m.meta ?? null,
    createdAt: at,
  }))
  await runBatch(db, [
    ...chunks(rows, 8).map((part) => db.insert(chatMessages).values(part)),
    db
      .update(chatThreads)
      .set({ updatedAt: at })
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId))),
  ])
  return rows
}

/** Replace a stored message's panel data (a delete confirmation being answered). */
export async function setMessageMeta(db: DB, userId: string, id: string, meta: ChatMessageMeta): Promise<void> {
  await db
    .update(chatMessages)
    .set({ meta })
    .where(and(eq(chatMessages.id, id), eq(chatMessages.userId, userId)))
}

/** Drop every message from position `seq` on: the last reply, to write it again. */
export async function truncateThread(db: DB, userId: string, threadId: string, seq: number): Promise<void> {
  await db
    .delete(chatMessages)
    .where(and(eq(chatMessages.threadId, threadId), eq(chatMessages.userId, userId), gte(chatMessages.seq, seq)))
}

export const stopInput = z.object({ threadId: z.string().min(1).max(64), requestId: z.string().min(1).max(64) })

/** The user tapped Stop on the reply that request `requestId` is writing. */
export async function requestStop(db: DB, userId: string, threadId: string, requestId: string): Promise<void> {
  await db
    .update(chatThreads)
    .set({ stopRequest: requestId })
    .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId)))
}

// How long a turn holds its thread without checking in. The turn checks in
// every second (keepTurn), so only a Worker that died mid-reply lets it lapse.
export const TURN_LEASE_MS = 30_000

/**
 * Take the thread for request `requestId`, so no other request writes it at
 * the same time. False while another turn holds it.
 */
export async function claimTurn(
  db: DB,
  userId: string,
  threadId: string,
  requestId: string,
  now = Date.now(),
): Promise<boolean> {
  const taken = await db
    .update(chatThreads)
    .set({ turn: requestId, turnAt: new Date(now) })
    .where(
      and(
        eq(chatThreads.id, threadId),
        eq(chatThreads.userId, userId),
        or(isNull(chatThreads.turn), lt(chatThreads.turnAt, new Date(now - TURN_LEASE_MS))),
      ),
    )
    .returning({ id: chatThreads.id })
  return taken.length > 0
}

/**
 * The turn checking in: it still holds the thread, and whether to go on. It
 * stops when the user tapped Stop on it, or when it lost the thread.
 */
export async function keepTurn(
  db: DB,
  userId: string,
  threadId: string,
  requestId: string,
  now = Date.now(),
): Promise<'go' | 'stop'> {
  const [row] = await db
    .update(chatThreads)
    .set({ turnAt: new Date(now) })
    .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId), eq(chatThreads.turn, requestId)))
    .returning({ stopRequest: chatThreads.stopRequest })
  return row && row.stopRequest !== requestId ? 'go' : 'stop'
}

export async function releaseTurn(db: DB, userId: string, threadId: string, requestId: string): Promise<void> {
  await db
    .update(chatThreads)
    .set({ turn: null, turnAt: null })
    .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId), eq(chatThreads.turn, requestId)))
}

export async function deleteThread(db: DB, userId: string, id: string): Promise<{ id: string }> {
  await runBatch(db, [
    db.delete(chatMessages).where(and(eq(chatMessages.threadId, id), eq(chatMessages.userId, userId))),
    db.delete(chatThreads).where(and(eq(chatThreads.id, id), eq(chatThreads.userId, userId))),
  ])
  return { id }
}
