// The assistant chat on this device: whether its panel is open, the
// conversation on it with the reply streaming in, and the half-written
// message. A store rather than context, like the selection: the panel, the
// sidebar's button and the ⌘J shortcut all reach it, and a reply keeps
// streaming while the panel is closed.
//
// Conversations live on the server, which stores each message as it lands
// (src/server/assistant); the panel loads them from there. What this device
// keeps, in localStorage per account, is which conversation was open, the
// draft, and whether the desktop panel was open, so a reload comes back to
// all three.
import {
  applyChatEvent,
  CHAT_QUOTE_MAX,
  chatTitle,
  keptForRetry,
  pendingApprovals,
  type ChatClock,
  type ChatEvent,
  type ChatMessage,
  type ChatQuote,
  type ChatRequest,
  type ChatThreadData,
} from './chat'
import { getChatPrefs } from './chat-prefs'
import { readChatEvents } from './chat-stream'
import { DESKTOP_QUERY } from './constants'
import { newId } from './id'

export type ChatStatus = 'idle' | 'loading' | 'streaming'

export interface ChatState {
  /** The account it belongs to. Another one on this device starts fresh. */
  owner: string | null
  /** The panel is showing: docked on a wide screen, a sheet on a phone. */
  open: boolean
  /** The list of past conversations in place of this one. */
  history: boolean
  threadId: string
  messages: ChatMessage[]
  /** `messages` are this thread's: loaded from the server, or written here. */
  loaded: boolean
  status: ChatStatus
  /** Why the last request failed. */
  error: string | null
  /** The thread's last reply broke off part-way (seen on loading it): it can carry on. */
  interrupted: boolean
  draft: string
  /** Text the user selected to ask about, going along with the next message. */
  quote: ChatQuote | null
}

/** What a turn needs from the app around it. */
export interface ChatHooks {
  clock: () => ChatClock
  /** What the user has open, in words. */
  screen: () => string | undefined
  /** The assistant changed tasks, projects, tags or the Todo pad: show them. */
  onChanged: () => void
  /**
   * A turn ended: this thread goes to the top of the list of conversations,
   * titled after its first message if it's new.
   */
  onSettled: (thread: { id: string; title: string }) => void
  loadThread: (id: string) => Promise<ChatThreadData | null>
}

const STORAGE_KEY = 'todo:chat'

// A conversation left alone this long isn't reopened by itself: the panel
// starts a new one, and the old one waits under History. Short conversations
// stay quick, and none grows without end.
const STALE_MS = 2 * 60 * 60 * 1000

interface Stored {
  owner: string
  open: boolean
  threadId: string
  draft: string
}

const fresh = (owner: string | null, threadId: string): ChatState => ({
  owner,
  open: false,
  history: false,
  threadId,
  messages: [],
  loaded: true,
  status: 'idle',
  error: null,
  interrupted: false,
  draft: '',
  quote: null,
})

// No id until there's an account to read: Workers forbid random values in
// module scope, and this module loads with the app shell on the server too.
let state: ChatState = fresh(null, '')
const listeners = new Set<() => void>()

function read(owner: string | null): ChatState {
  const base = fresh(owner, newId('chat'))
  if (!owner || typeof window === 'undefined') return base
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const stored = raw ? (JSON.parse(raw) as Partial<Stored>) : null
    if (stored?.owner !== owner) return base
    return {
      ...base,
      // Only the docked panel reopens by itself: a sheet popping up over a
      // phone's screen on load would be in the way.
      open: !!stored.open && window.matchMedia(DESKTOP_QUERY).matches,
      threadId: typeof stored.threadId === 'string' ? stored.threadId : base.threadId,
      draft: typeof stored.draft === 'string' ? stored.draft : '',
      loaded: false,
    }
  } catch {
    return base
  }
}

function write(next: ChatState): void {
  if (!next.owner) return
  const stored: Stored = { owner: next.owner, open: next.open, threadId: next.threadId, draft: next.draft }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Private mode or over quota: it still works, it just won't come back.
  }
}

function publish(patch: Partial<ChatState>): void {
  const next = { ...state, ...patch }
  const persist =
    next.open !== state.open ||
    next.threadId !== state.threadId ||
    next.draft !== state.draft ||
    next.owner !== state.owner
  state = next
  if (persist) write(next)
  for (const l of listeners) l()
}

export function subscribeChat(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** This account's chat, read from the device the first time it's asked for. */
export function chatFor(owner: string | null): ChatState {
  if (state.owner !== owner) {
    stopChat()
    state = read(owner)
  }
  return state
}

export function getChat(): ChatState {
  return state
}

export function setChatOpen(open: boolean): void {
  if (open !== state.open) publish({ open })
}

export function setChatHistory(history: boolean): void {
  if (history !== state.history) publish({ history })
}

export function setChatDraft(draft: string): void {
  if (draft !== state.draft) publish({ draft })
}

/** Point the next message at some text, or take it away (null). */
export function setChatQuote(quote: ChatQuote | null): void {
  publish({ quote: quote && { ...quote, text: quote.text.slice(0, CHAT_QUOTE_MAX) }, ...(quote ? { history: false } : {}) })
}

// ---- Streaming ----

type Request = Omit<ChatRequest, 'threadId' | 'requestId' | 'clock' | 'screen'>

// The request writing a reply right now, if any.
let active: { ctrl: AbortController; threadId: string; requestId: string } | null = null
// The last request that failed, which Retry sends again as it was, same id,
// so the server carries on from whatever of it got stored.
let failed: { threadId: string; requestId: string; request: Request } | null = null

/** Whether Retry can send the request that just failed again. */
export const canResend = () => failed?.threadId === state.threadId

// Text arrives a few words at a time. Applying each piece as it comes would
// render the reply dozens of times a second, so they're gathered and applied
// once a frame.
let queued: ChatEvent[] = []
let frame = 0
// The reply carrying on after an answer starts a paragraph of its own, rather
// than running on from the text it wrote before asking.
let newParagraph = false

function flush(): void {
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  if (!queued.length) return
  let messages = state.messages
  for (const event of queued) {
    if (event.type === 'text' && newParagraph) {
      newParagraph = false
      const last = messages.at(-1)
      if (last?.role === 'assistant' && last.parts.at(-1)?.type === 'text') {
        messages = [...messages.slice(0, -1), { ...last, parts: [...last.parts, { type: 'text', text: '' }] }]
      }
    }
    messages = applyChatEvent(messages, event)
  }
  queued = []
  publish({ messages })
}

function enqueue(event: ChatEvent): void {
  queued.push(event)
  if (!frame) frame = requestAnimationFrame(flush)
}

async function failureOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) return body.error
  } catch {
    // Not JSON: fall through to the status.
  }
  return res.status === 401 ? 'Sign in again to use the assistant.' : `The assistant couldn't answer (${res.status}).`
}

// Counts the requests, so one that was stopped and finishes late leaves the
// state to the request that took its place.
let runs = 0

/** Send one request and play its reply into the conversation. */
async function run(request: Request, hooks: ChatHooks, requestId = newId('req')): Promise<void> {
  active?.ctrl.abort()
  const ctrl = new AbortController()
  const threadId = state.threadId
  active = { ctrl, threadId, requestId }
  failed = null
  const turn = ++runs
  publish({ status: 'streaming', error: null, interrupted: false })
  let ended = false
  let sync = false
  let failure: string | null = null
  try {
    // The settings as they are now, so a retry runs on whatever was picked since.
    const body: ChatRequest = {
      ...getChatPrefs(),
      ...request,
      threadId,
      requestId,
      clock: hooks.clock(),
      screen: hooks.screen(),
    }
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    if (!res.ok || !res.body) throw new Error(await failureOf(res))
    for await (const event of readChatEvents(res.body)) {
      if (event.type === 'error') {
        failure = event.message
        continue
      }
      if (event.type === 'sync') {
        sync = true
        continue
      }
      if (event.type === 'end') ended = true
      if (event.type === 'tool' && event.part.changed && event.part.status === 'done') hooks.onChanged()
      enqueue(event)
    }
    if (!ended && !failure) failure = 'The reply was cut off. Try again.'
  } catch (err) {
    if (!ctrl.signal.aborted) {
      failure = err instanceof TypeError ? 'Lost the connection. Try again.' : (err as Error).message
    }
  } finally {
    if (active?.ctrl === ctrl) active = null
    if (turn === runs && state.threadId === threadId) {
      flush()
      if (failure) failed = { threadId, requestId, request }
      publish({ status: 'idle', error: failure })
      // A retry of a turn that had already finished: show it as stored.
      if (sync) void reload(threadId, hooks)
    }
    hooks.onSettled({ id: threadId, title: chatTitle(request.text ?? '') || 'New chat' })
  }
}

async function reload(threadId: string, hooks: ChatHooks): Promise<void> {
  const thread = await hooks.loadThread(threadId).catch(() => null)
  if (thread && state.threadId === threadId && state.status === 'idle') {
    publish({ messages: thread.messages, interrupted: thread.interrupted })
  }
}

/** Send a message. */
export function sendChat(text: string, hooks: ChatHooks): void {
  const typed = text.trim()
  if (!typed || state.status !== 'idle') return
  const quote = state.quote ?? undefined
  const user: ChatMessage = { id: newId('msg'), role: 'user', parts: [{ type: 'text', text: typed }], ...(quote ? { quote } : {}) }
  const reply: ChatMessage = { id: newId('msg'), role: 'assistant', parts: [] }
  publish({ history: false, loaded: true, draft: '', quote: null, messages: [...state.messages, user, reply] })
  void run({ text: typed, ...(quote ? { quote } : {}) }, hooks)
}

/** Stop the reply being written. The server keeps what's been written so far. */
export function stopChat(hooks?: ChatHooks): void {
  if (!active) return
  const { ctrl, threadId, requestId } = active
  active = null
  // Hanging up is enough when the Worker notices; this tells it either way.
  void fetch('/api/chat', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ threadId, requestId }),
  }).catch(() => {})
  ctrl.abort()
  flush()
  const last = state.messages.at(-1)
  const messages =
    last?.role === 'assistant' ? [...state.messages.slice(0, -1), { ...last, ended: 'stopped' as const }] : state.messages
  publish({ status: 'idle', messages })
  // A tool may have finished after the panel stopped listening.
  hooks?.onChanged()
}

/** Write the last reply again. */
export function regenerateChat(hooks: ChatHooks): void {
  if (state.status !== 'idle') return
  const base = state.messages.at(-1)?.role === 'assistant' ? state.messages.slice(0, -1) : state.messages
  publish({ messages: [...base, { id: newId('msg'), role: 'assistant', parts: [] }] })
  void run({ regenerate: true }, hooks)
}

/**
 * Carry on with a reply that failed or broke off: the request that failed,
 * sent again as it was, or, for a thread that was found broken off, a request
 * to carry on. What the server already has of the reply stays on screen.
 */
export function retryChat(hooks: ChatHooks): void {
  if (state.status !== 'idle') return
  const last = state.messages.at(-1)
  const reply = last?.role === 'assistant' ? keptForRetry(last) : { id: newId('msg'), role: 'assistant' as const, parts: [] }
  const base = last?.role === 'assistant' ? state.messages.slice(0, -1) : state.messages
  publish({ messages: [...base, reply] })
  const again = canResend() ? failed : null
  if (again) void run(again.request, hooks, again.requestId)
  else void run({ regenerate: true }, hooks)
}

/** Answer the calls the last reply is waiting on: all of them, yes or no. */
export function answerChat(yes: boolean, hooks: ChatHooks): void {
  const last = state.messages.at(-1)
  const asks = pendingApprovals(last)
  if (!last || !asks.length || state.status !== 'idle') return
  const parts = last.parts.map((p) =>
    p.type === 'tool' && p.status === 'approval' ? { ...p, status: yes ? ('running' as const) : ('declined' as const) } : p,
  )
  publish({ messages: [...state.messages.slice(0, -1), { ...last, parts }] })
  newParagraph = true
  void run({ approvals: Object.fromEntries(asks.map((p) => [p.id, yes])) }, hooks)
}

export function newChat(): void {
  stopChat()
  publish({ ...fresh(state.owner, newId('chat')), open: state.open, draft: state.draft, quote: state.quote })
}

/**
 * Open a conversation. `restoring` is the panel bringing back the one this
 * device had open: if that's gone quiet for a while, a new one starts instead.
 */
export async function openChat(id: string, hooks: Pick<ChatHooks, 'loadThread'>, restoring = false): Promise<void> {
  stopChat()
  publish({ threadId: id, messages: [], loaded: false, status: 'loading', history: false, error: null, interrupted: false })
  try {
    const thread = await hooks.loadThread(id)
    if (state.threadId !== id || state.status !== 'loading') return
    if (restoring && thread && Date.now() - thread.updatedAt > STALE_MS) return newChat()
    publish({ messages: thread?.messages ?? [], interrupted: thread?.interrupted ?? false, loaded: true, status: 'idle' })
  } catch {
    if (state.threadId !== id || state.status !== 'loading') return
    publish({ status: 'idle', error: "Couldn't open this chat." })
  }
}

/** A conversation was deleted: if it's the open one, start a new one. */
export function forgetThread(id: string): void {
  if (state.threadId === id) newChat()
}

// Sign-out: the conversation is the account's, so it doesn't stay on the device.
export function forgetChat(): void {
  stopChat()
  failed = null
  state = fresh(null, '')
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is blocked, so nothing was stored.
  }
  for (const l of listeners) l()
}
