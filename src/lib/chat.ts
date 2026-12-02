// The assistant chat's shapes, shared by the panel (src/components/Chat*.tsx)
// and the server (/api/chat, src/server/assistant). The server keeps a
// conversation as Anthropic-style content blocks (text, tool_use, tool_result)
// in the order they happened; the panel sees it as these: a user bubble, then
// one assistant message whose parts are its text and the tool calls it made,
// in order.

/** One stored content block, an Anthropic-style content block kept as JSON. */
export type ChatStoredBlock = { type: string } & Record<string, unknown>

/** Where a tool call stands. `approval` waits on the user to say yes to it. */
export type ChatToolStatus = 'running' | 'done' | 'error' | 'approval' | 'declined'

export interface ChatToolInfo {
  status: ChatToolStatus
  /** What the call does or did, in plain words: "Added “Buy milk”". */
  label: string
  /** More to show under a call waiting on the user: the names it takes. */
  items?: string[]
  /** A call waiting on the user deletes something for good (a missing flag is an older delete). */
  destructive?: boolean
  /**
   * The question the user was asked, "Delete “Buy milk”", kept once they've
   * answered, so the call still shows as a card with how it went.
   */
  asked?: string
  /** The tasks it made or changed, so its chip can open one. */
  taskIds?: string[]
  /** It changed the user's data, so the app's lists need a refresh. */
  changed?: boolean
}

/** How a reply ended when it didn't simply finish. */
export type ChatReplyEnd = 'stopped' | 'refused' | 'limit'

/** What a stored message carries besides its content. */
export interface ChatMessageMeta {
  /** Each tool call's chip, by tool call id, as of when it ran. */
  tools?: Record<string, ChatToolInfo>
  ended?: ChatReplyEnd
  /** The request that stored this user message, so a retry of it isn't stored twice. */
  requestId?: string
  /** What the user pointed the assistant at with this message. */
  quote?: ChatQuote
}

/**
 * Text the user selected and asked the assistant about, and where it is in
 * words ('the notebook “Ideas” (id nb_…)'), so "tidy this" knows what this is.
 */
export interface ChatQuote {
  source: string
  text: string
}

/** The most of a selection that goes along with a message: a whole notebook's page. */
export const CHAT_QUOTE_MAX = 20_000

export interface ChatToolPart extends ChatToolInfo {
  type: 'tool'
  /** The tool call's id. */
  id: string
  name: string
}

export interface ChatTextPart {
  type: 'text'
  text: string
}

export type ChatPart = ChatTextPart | ChatToolPart

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  parts: ChatPart[]
  ended?: ChatReplyEnd
  /** A user message's request, once it's stored. */
  requestId?: string
  /** What the user pointed the assistant at with it. */
  quote?: ChatQuote
}

export interface ChatThreadSummary {
  id: string
  title: string
  /** Epoch ms of the last message. */
  updatedAt: number
}

export interface ChatThreadData extends ChatThreadSummary {
  messages: ChatMessage[]
  /** Its last reply broke off part-way (an error, a lost connection): it can carry on. */
  interrupted: boolean
}

/** Why a streamed reply ended: `approval` means it waits on a confirmation. */
export type ChatEndReason = 'done' | 'approval' | ChatReplyEnd

/**
 * One event of the /api/chat response stream. `sync` says the conversation
 * holds more than this stream showed (a retry of a turn that had already
 * finished), so the panel should load it again.
 */
export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; part: ChatToolPart }
  | { type: 'end'; reason: ChatEndReason }
  | { type: 'error'; message: string }
  | { type: 'sync' }

/** The user's clock, so "today" and "tomorrow" mean theirs. */
export interface ChatClock {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM */
  time: string
  /** IANA name, e.g. "Asia/Makassar". */
  timeZone: string
}

/**
 * The models the panel offers, most capable first. The gateway's
 * project allows them all; Haiku takes no effort setting, and the gateway
 * leaves it off for it.
 */
export const CHAT_MODELS = [
  { id: 'claude-fable-5-1', label: 'Fable 5.1', effort: true },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', effort: true },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', effort: true },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5', effort: false },
] as const

export type ChatModelId = (typeof CHAT_MODELS)[number]['id']

/** How hard the model thinks before it answers, least first. */
export const CHAT_EFFORTS = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra high' },
  { id: 'max', label: 'Max' },
] as const

export type ChatEffort = (typeof CHAT_EFFORTS)[number]['id']

/**
 * What the assistant may do without asking, strictest first. `read` looks
 * things up and changes nothing, `ask` waits for a yes on every change,
 * `deletes` waits only on deletes and on links the server would fetch, and `auto` never waits.
 */
export const CHAT_PERMISSIONS = [
  { id: 'read', label: 'Read only', hint: 'Looks things up, changes nothing' },
  { id: 'ask', label: 'Confirm changes', hint: 'Asks before every change' },
  { id: 'deletes', label: 'Confirm deletes', hint: 'Asks before deleting anything or attaching a link' },
  { id: 'auto', label: 'Full access', hint: 'Changes and deletes without asking' },
] as const

export type ChatPermission = (typeof CHAT_PERMISSIONS)[number]['id']

/** Who answers and how: picked in the panel, sent with every request. */
export interface ChatSettings {
  model: ChatModelId
  effort: ChatEffort
  permission: ChatPermission
}

/** Quick answers that still work dates out right, with full access: it never stops to ask. */
export const DEFAULT_CHAT_SETTINGS: ChatSettings = { model: 'claude-opus-5-5', effort: 'low', permission: 'auto' }

const ids = <T extends { id: string }>(list: readonly T[]) => list.map((x) => x.id) as [T['id'], ...T['id'][]]
export const CHAT_MODEL_IDS = ids(CHAT_MODELS)
export const CHAT_EFFORT_IDS = ids(CHAT_EFFORTS)
export const CHAT_PERMISSION_IDS = ids(CHAT_PERMISSIONS)

/** Settings from whatever was stored or sent, each field checked on its own. */
export function parseChatSettings(raw: unknown): ChatSettings {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_CHAT_SETTINGS
  const pick = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback
  return {
    model: pick(CHAT_MODEL_IDS, v.model, d.model),
    effort: pick(CHAT_EFFORT_IDS, v.effort, d.effort),
    permission: pick(CHAT_PERMISSION_IDS, v.permission, d.permission),
  }
}

/** Body of POST /api/chat: one of `text`, `approvals` or `regenerate`. */
export interface ChatRequest extends Partial<ChatSettings> {
  threadId: string
  /**
   * Picked by the panel, so a Stop can name the reply it's for. A retry sends
   * the same request again, same id: if the server stored it the first time,
   * it carries on from there instead of storing it twice.
   */
  requestId: string
  /** A new message from the user. */
  text?: string
  /** Answers to the calls waiting on a yes, by tool call id: true goes ahead. */
  approvals?: Record<string, boolean>
  /**
   * Answer the last message again: drop the last reply and write a new one,
   * or, when the last turn broke off before its reply, carry on from there.
   */
  regenerate?: boolean
  clock: ChatClock
  /** What the user has open, in words, so "add it here" knows where here is. */
  screen?: string
  /** What the user selected and asked about, with a new message. */
  quote?: ChatQuote
}

export const CHAT_MESSAGE_MAX = 8000
const TITLE_MAX = 60

/** A thread's title: its first message, on one line and cut short. */
export function chatTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…` : line
}

/**
 * `messages` with one stream event applied. Text goes to the reply being
 * written (the last message). A tool event replaces the chip with the same id
 * wherever it is, since sending a new message declines the deletes an earlier
 * reply was waiting on, and only adds a chip to the reply when it's new.
 */
export function applyChatEvent(messages: ChatMessage[], event: ChatEvent): ChatMessage[] {
  const last = messages.at(-1)
  if (event.type === 'tool') {
    for (let m = messages.length - 1; m >= 0; m--) {
      const i = messages[m].parts.findIndex((p) => p.type === 'tool' && p.id === event.part.id)
      if (i === -1) continue
      const parts = messages[m].parts.map((p, j) => (j === i ? event.part : p))
      return messages.map((msg, j) => (j === m ? { ...msg, parts } : msg))
    }
    if (last?.role !== 'assistant') return messages
    return [...messages.slice(0, -1), { ...last, parts: [...last.parts, event.part] }]
  }
  if (last?.role !== 'assistant') return messages
  if (event.type === 'text') {
    const parts = [...last.parts]
    const tail = parts.at(-1)
    if (tail?.type === 'text') parts[parts.length - 1] = { ...tail, text: tail.text + event.delta }
    else parts.push({ type: 'text', text: event.delta })
    return [...messages.slice(0, -1), { ...last, parts }]
  }
  if (event.type === 'end' && event.reason !== 'done' && event.reason !== 'approval') {
    return [...messages.slice(0, -1), { ...last, ended: event.reason }]
  }
  return messages
}

/** Tool calls in `message` still waiting on the user to confirm. */
export function pendingApprovals(message: ChatMessage | undefined): ChatToolPart[] {
  if (message?.role !== 'assistant') return []
  return message.parts.filter((p): p is ChatToolPart => p.type === 'tool' && p.status === 'approval')
}

/**
 * What of a reply that failed part-way stays while it's retried: everything up
 * to its last finished tool call, which the server has stored and carries on
 * from. Text after that, and a call that never finished, get written again.
 */
export function keptForRetry(message: ChatMessage): ChatMessage {
  let last = -1
  message.parts.forEach((p, i) => {
    if (p.type === 'tool' && p.status !== 'running' && p.status !== 'approval') last = i
  })
  return { id: message.id, role: message.role, parts: message.parts.slice(0, last + 1) }
}

/**
 * Whether a reply can be written again. Not once it changed anything: doing it
 * again would add the same task twice.
 */
export function canRegenerate(message: ChatMessage | undefined): boolean {
  if (message?.role !== 'assistant') return false
  return message.parts.every((p) => p.type === 'text' || (!p.changed && p.status !== 'approval'))
}

/**
 * A reply as the panel lays it out: its text, each run of tool calls folded
 * into one activity line, and each call the user was asked about as a card.
 * Calls still waiting on a yes (`waiting`, the last reply only) share one card
 * where the first of them is, since one answer settles them all.
 */
export type ReplyBlock =
  | { kind: 'text'; text: string }
  | { kind: 'steps'; steps: ChatToolPart[] }
  | { kind: 'ask'; asks: ChatToolPart[] }
  | { kind: 'card'; part: ChatToolPart }

export function replyBlocks(parts: ChatPart[], waiting: boolean): ReplyBlock[] {
  const out: ReplyBlock[] = []
  let ask: { kind: 'ask'; asks: ChatToolPart[] } | null = null
  for (const part of parts) {
    const tail = out.at(-1)
    if (part.type === 'text') out.push({ kind: 'text', text: part.text })
    else if (part.status === 'approval' && waiting) {
      if (ask) ask.asks.push(part)
      else out.push((ask = { kind: 'ask', asks: [part] }))
    } else if (part.asked || part.status === 'approval') out.push({ kind: 'card', part })
    else if (tail?.kind === 'steps') tail.steps.push(part)
    else out.push({ kind: 'steps', steps: [part] })
  }
  return out
}

/**
 * What a folded run of tool calls says once it's done: the change it made, or
 * the first of several and how many more, or else what it looked at first.
 */
export function stepsSummary(steps: ChatToolPart[]): string {
  const done = steps.filter((s) => s.status === 'done')
  const changes = done.filter((s) => s.changed)
  if (changes.length) return changes.length === 1 ? changes[0].label : `${changes[0].label} and ${changes.length - 1} more`
  return (done[0] ?? steps[0]).label
}
