// A stored conversation read two ways: as the messages that go to the AI
// gateway, and as what the chat panel shows.
import type { ChatMessageRow } from '@/db/schema'
import type { ChatMessage, ChatStoredBlock, ChatToolInfo, ChatToolPart } from '@/lib/chat'
import type { GatewayMessage } from './gateway'
import { runningLabel } from './labels'

/** Blocks built here (tool results, a note), typed as stored. */
export const asStored = (blocks: readonly object[]) => blocks as unknown as ChatStoredBlock[]

const isText = (b: ChatStoredBlock): b is ChatStoredBlock & { text: string } =>
  b.type === 'text' && typeof b.text === 'string'

/** The words of a stored message's text blocks, joined as the panel shows them. */
export const textOf = (blocks: ChatStoredBlock[]) =>
  blocks
    .filter(isText)
    .map((b) => b.text)
    .filter((t) => t.trim())
    .join('\n\n')

export interface OpenCall {
  id: string
  name: string
  input: unknown
}

/**
 * Tool calls with no result yet: a delete waiting on the user, or a call cut
 * off while it ran. A result can come several messages later (a delete's
 * comes with the user's answer), so this looks at the whole conversation.
 */
export function openCalls(rows: ChatMessageRow[]): OpenCall[] {
  const answered = new Set<string>()
  for (const row of rows) {
    if (row.role !== 'user') continue
    for (const b of row.content) if (b.type === 'tool_result') answered.add(String(b.tool_use_id))
  }
  const open: OpenCall[] = []
  for (const row of rows) {
    if (row.role !== 'assistant') continue
    for (const b of row.content) {
      if (b.type === 'tool_use' && !answered.has(String(b.id))) open.push({ id: String(b.id), name: String(b.name), input: b.input })
    }
  }
  return open
}

/** Whether a delete is waiting on the user to say yes or no. */
export function awaitsAnswer(rows: ChatMessageRow[]): boolean {
  const infos = toolInfos(rows)
  return openCalls(rows).some((c) => infos.get(c.id)?.status === 'approval')
}

/** Index of the last message the user typed, or -1. */
export function lastTypedIndex(rows: ChatMessageRow[]): number {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].role === 'user' && rows[i].content.some((b) => isText(b) && b.text.trim())) return i
  }
  return -1
}

/**
 * The conversation as the panel shows it: each message the user typed, then
 * one reply per turn that gathers the text and tool calls of every model call
 * it took. System notes stay hidden, and so does anything else model-internal.
 */
export function toChatMessages(rows: ChatMessageRow[]): ChatMessage[] {
  const out: ChatMessage[] = []
  const calls = new Map<string, ChatToolPart>()
  let reply: ChatMessage | null = null

  for (const row of rows) {
    const tools = row.meta?.tools ?? {}
    if (row.role === 'assistant') {
      if (!reply) {
        reply = { id: row.id, role: 'assistant', parts: [] }
        out.push(reply)
      }
      for (const block of row.content) {
        if (isText(block) && block.text.trim()) {
          const tail = reply.parts.at(-1)
          if (tail?.type === 'text') tail.text += `\n\n${block.text}`
          else reply.parts.push({ type: 'text', text: block.text })
        } else if (block.type === 'tool_use') {
          const id = String(block.id)
          const name = String(block.name)
          const part: ChatToolPart = { type: 'tool', id, name, status: 'running', label: runningLabel(name, block.input) }
          Object.assign(part, tools[id])
          reply.parts.push(part)
          calls.set(id, part)
        }
      }
      if (row.meta?.ended) reply.ended = row.meta.ended
    } else if (row.role === 'user') {
      for (const block of row.content) {
        if (block.type !== 'tool_result') continue
        const part = calls.get(String(block.tool_use_id))
        if (part) Object.assign(part, tools[part.id] ?? { status: block.is_error ? 'error' : 'done' })
      }
      // A reply stopped (or cut short) right after its tools ran says so here.
      if (reply && row.meta?.ended) reply.ended = row.meta.ended
      const typed = textOf(row.content)
      if (typed) {
        const { requestId, quote } = row.meta ?? {}
        out.push({
          id: row.id,
          role: 'user',
          parts: [{ type: 'text', text: typed }],
          ...(requestId ? { requestId } : {}),
          ...(quote ? { quote } : {}),
        })
        reply = null
      }
    }
  }
  // A call with no result was cut off, unless it waits beside a delete the
  // user hasn't answered yet.
  const waiting = awaitsAnswer(rows) ? new Set(openCalls(rows).map((c) => c.id)) : new Set<string>()
  for (const part of calls.values()) if (part.status === 'running' && !waiting.has(part.id)) part.status = 'error'
  return out
}

/**
 * Each tool call's chip as it stands now: the reply's own (a question, or
 * "running" as it started), then whatever the results that came after say.
 */
export function toolInfos(rows: ChatMessageRow[]): Map<string, ChatToolInfo> {
  const infos = new Map<string, ChatToolInfo>()
  for (const row of rows) {
    for (const [id, info] of Object.entries(row.meta?.tools ?? {})) infos.set(id, { ...infos.get(id), ...info })
  }
  return infos
}

/**
 * Whether the last turn broke off before its reply was done (an error, a lost
 * connection), so it can carry on: the conversation ends on a user message, a
 * note or tool results, or on tool calls that never got theirs.
 */
export function isInterrupted(rows: ChatMessageRow[]): boolean {
  const last = rows.at(-1)
  if (!last || last.meta?.ended || awaitsAnswer(rows)) return false
  if (last.role !== 'assistant') return true
  return openCalls(rows).length > 0
}

/** A tool result as one line of a message to the model. */
const resultLine = (b: ChatStoredBlock, names: Map<string, string>) => {
  const id = String(b.tool_use_id)
  const content = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? null)
  return `[Result of ${names.get(id) ?? 'a tool'} (call ${id})${b.is_error ? ', failed' : ''}: ${content}]`
}

/**
 * The conversation as the gateway takes it: each turn the user started (what
 * they typed, the answers to the deletes it carries, and the note on their
 * date and screen) as one user message, and everything the reply did as one
 * assistant message. One reply is one message, so a conversation that only
 * grew by a turn lets the gateway carry on the session it already holds.
 *
 * A turn starts at a user message with a request id. The results a reply's own
 * calls got in between belong to the reply. A conversation that ends on
 * results (a reply that broke off) ends on them as a user message, so the
 * model can carry on from there.
 */
export function toGatewayMessages(rows: ChatMessageRow[]): GatewayMessage[] {
  const names = new Map<string, string>()
  const out: GatewayMessage[] = []
  let current: GatewayMessage | null = null
  rows.forEach((row, i) => {
    if (row.role === 'user' && (row.meta?.requestId || i === rows.length - 1)) {
      const lines = row.content.filter((b) => b.type === 'tool_result').map((b) => resultLine(b, names))
      const typed = textOf(row.content)
      if (typed) lines.push(typed)
      current = { id: row.id, role: 'user', parts: [{ type: 'text', text: lines.join('\n\n') }] }
      out.push(current)
    } else if (row.role === 'system') {
      if (current?.role === 'user') current.parts.push({ type: 'text', text: `\n<context>\n${textOf(row.content)}\n</context>` })
    } else {
      if (current?.role !== 'assistant') {
        current = { id: row.id, role: 'assistant', parts: [] }
        out.push(current)
      }
      if (row.role !== 'assistant') return
      for (const b of row.content) {
        if (isText(b) && b.text.trim()) current.parts.push({ type: 'text', text: b.text })
        else if (b.type === 'tool_use') {
          names.set(String(b.id), String(b.name))
          current.parts.push({
            type: 'dynamic-tool',
            toolCallId: String(b.id),
            toolName: String(b.name),
            state: 'input-available',
            input: b.input,
          })
        }
      }
    }
  })
  return out
}
