// One turn of the assistant. It takes what the user sent (a message, answers
// to delete confirmations, or "answer that again"), sends the conversation to
// the AI gateway, runs the app's tools as the model calls them until the reply
// is done, streams what happens to the panel, and stores each message as it
// lands, so a reload or a dropped connection keeps everything that happened.
// The model, the effort and what may run without asking come with the request
// (picked in the panel). A call that has to wait for a yes doesn't run when the
// model makes it: the panel asks the user, and the next turn runs it (or
// doesn't) with their answer. A read-only chat turns every change down.
import type { DB } from '@/db'
import type { ChatMessageRow } from '@/db/schema'
import {
  chatTitle,
  parseChatSettings,
  DEFAULT_CHAT_SETTINGS,
  type ChatEvent,
  type ChatSettings,
  type ChatReplyEnd,
  type ChatRequest,
  type ChatStoredBlock,
  type ChatToolInfo,
} from '@/lib/chat'
import * as chatSvc from '../services/chat'
import type { ExternalTools } from '../services/mcp-servers'
import { listProjects } from '../services/projects'
import { confirmLabels } from './confirmations'
import { GatewayError, type ChatModel, type GatewayRequest } from './gateway'
import {
  asStored,
  awaitsAnswer,
  isInterrupted,
  lastTypedIndex,
  openCalls,
  textOf,
  toGatewayMessages,
  toolInfos,
  type OpenCall,
} from './history'
import { doneLabel, runningLabel, touchedTaskIds } from './labels'
import { lastProjectList, SYSTEM_PROMPT, turnNote } from './prompt'
import {
  assistantTools,
  callPolicy,
  CONFIRM_TOOLS,
  READ_ONLY_TOOLS,
  runAssistantTool,
  type AssistantCtx,
} from './tools'

export type { ChatModel } from './gateway'

// How long a turn waits for its thread to come free: the reply before it may
// still be finishing a Stop, which takes up to a check-in to reach it.
const CLAIM_WAIT_MS = 15_000
// How often a running turn checks in: it keeps hold of its thread, and finds
// out whether the user tapped Stop.
const CHECK_IN_MS = 1000

// What a call waiting on a yes answers the model while the panel asks the
// user. It isn't an error: the call is waiting, and its real result comes with
// the next message.
const AWAITING_ANSWER =
  'Not run yet: the app is asking the user to confirm this in the chat panel. It runs as soon as they say yes, ' +
  "and their next message tells you how it went. Don't call it again, and don't ask them about it: the panel " +
  'already shows the question. End your reply here.'

// What a change answers while the chat is read only.
const READ_ONLY_ANSWER =
  "Not run: the user has this chat set to read only, so nothing changed. Don't try another tool that changes " +
  'anything. Tell them what you would do, and that they can allow changes from the permission menu under the ' +
  'message box.'

/** The model and effort the panel picked; a request without them gets the defaults. */
export function gatewayRequest(
  threadId: string,
  rows: ChatMessageRow[],
  settings: Pick<ChatSettings, 'model' | 'effort'> = DEFAULT_CHAT_SETTINGS,
  external?: ExternalTools,
): GatewayRequest {
  return {
    id: threadId,
    messages: toGatewayMessages(rows),
    system: SYSTEM_PROMPT,
    tools: assistantTools(external?.tools),
    model: settings.model,
    effort: settings.effort,
  }
}

/** A request the turn can't act on. */
export class ChatRequestError extends Error {}

/** What to tell the user when a turn fails. */
export function describeError(err: unknown): string {
  if (err instanceof ChatRequestError) return err.message
  if (err instanceof GatewayError) {
    switch (err.kind) {
      case 'auth':
        return 'The AI gateway refused the key. Check GATEWAY_KEY.'
      case 'offline':
        return 'The AI gateway is offline right now. Try again in a little while.'
      case 'busy':
        return 'The assistant is busy right now. Try again in a minute.'
      case 'unreachable':
        return "Couldn't reach the AI gateway. Try again in a moment."
      case 'rejected':
        // Trying again sends the same request, so say what it objected to.
        return `The AI gateway turned the request down: ${err.message}`
    }
  }
  return 'Something went wrong. Try again.'
}

export interface TurnDeps {
  db: DB
  d1: D1Database
  userId: string
  model: ChatModel
  emit: (event: ChatEvent) => void
  /** Aborts when the user stops the reply or leaves. */
  signal: AbortSignal
  now?: () => number
  /** The tools of the other MCP servers the user connected. */
  externalTools?: () => Promise<ExternalTools>
}

interface ToolResult {
  type: 'tool_result'
  tool_use_id: string
  content: string
  is_error?: true
}

interface Settled {
  result: ToolResult
  info: ChatToolInfo
}

const errorResult = (id: string, content: string): ToolResult => ({
  type: 'tool_result',
  tool_use_id: id,
  content,
  is_error: true,
})

const failed = (id: string, content: string, call: OpenCall): Settled => ({
  result: errorResult(id, content),
  info: { status: 'error', label: runningLabel(call.name, call.input) },
})

async function runCall(ctx: AssistantCtx, call: OpenCall, label?: string): Promise<Settled> {
  const out = await runAssistantTool(ctx, call.name, call.input)
  const result: ToolResult = { type: 'tool_result', tool_use_id: call.id, content: out.text }
  if (!out.ok) return { result: { ...result, is_error: true }, info: { status: 'error', label: runningLabel(call.name, call.input) } }
  const taskIds = touchedTaskIds(call.name, out.value)
  return {
    result,
    info: {
      status: 'done',
      label: label ?? doneLabel(call.name, call.input, out.value),
      ...(taskIds ? { taskIds } : {}),
      ...(READ_ONLY_TOOLS.has(call.name) ? {} : { changed: true }),
    },
  }
}

/**
 * A call the last reply left without a result. A call the user just answered
 * runs or doesn't, whatever the permission is now: they said yes to that one.
 * A call that waited beside one runs once they've answered, and never if they
 * moved on. Any other call was cut off while it ran, so it may or may not have
 * taken effect, and Claude is told so.
 */
async function settle(
  ctx: AssistantCtx,
  call: OpenCall,
  asked: ChatToolInfo | undefined,
  req: ChatRequest,
  waiting: boolean,
): Promise<Settled> {
  if (asked?.status === 'approval') {
    const labels = await confirmLabels(ctx, call.name, call.input)
    const answer = req.approvals?.[call.id]
    // The card the panel showed, kept with the answer.
    const card: Partial<ChatToolInfo> = {
      asked: asked.asked ?? asked.label,
      destructive: asked.destructive ?? true,
      ...(asked.items?.length ? { items: asked.items } : {}),
    }
    if (answer === true) {
      const ran = await runCall(ctx, call, labels.done)
      return { ...ran, info: { ...ran.info, ...card } }
    }
    const what = CONFIRM_TOOLS.has(call.name) ? 'nothing was deleted' : 'nothing changed'
    const why = answer === false ? `The user said no, so ${what}.` : `The user didn't confirm, so ${what}.`
    return { result: errorResult(call.id, why), info: { status: 'declined', label: labels.declined, ...card } }
  }
  if (waiting) {
    return req.approvals
      ? runCall(ctx, call)
      : failed(call.id, "This call never ran: it waited on a question the user didn't answer.", call)
  }
  return failed(
    call.id,
    'The reply was cut off while this call ran, so it may or may not have taken effect. Check before trying it again.',
    call,
  )
}

const isToolUse = (b: ChatStoredBlock) => b.type === 'tool_use'
const toolUse = (call: OpenCall): ChatStoredBlock => ({ type: 'tool_use', id: call.id, name: call.name, input: call.input })
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
// The gateway ends a turn that hit its project's step limit with this error.
const isStepLimit = (text: string) => text.includes('error_max_turns')

/**
 * Run one turn on a thread. Only one turn writes a thread at a time: this
 * one waits for the thread to come free, holds it while it runs, and checks
 * in every second, which is also how it learns the user tapped Stop.
 */
export async function runTurn(deps: TurnDeps, req: ChatRequest): Promise<void> {
  const { db, userId } = deps
  const title = chatTitle(req.text ?? '') || 'New chat'
  await chatSvc.ensureThread(db, userId, req.threadId, title, (deps.now ?? Date.now)())

  const deadline = Date.now() + CLAIM_WAIT_MS
  while (!(await chatSvc.claimTurn(db, userId, req.threadId, req.requestId))) {
    if (Date.now() > deadline || deps.signal.aborted) {
      throw new ChatRequestError('The last reply is still finishing. Try again in a moment.')
    }
    await sleep(250)
  }
  const stop = new AbortController()
  const onAbort = () => stop.abort()
  deps.signal.addEventListener('abort', onAbort)
  const checkIn = setInterval(() => {
    chatSvc
      .keepTurn(db, userId, req.threadId, req.requestId)
      .then((next) => next === 'stop' && stop.abort())
      .catch(() => {})
  }, CHECK_IN_MS)
  try {
    await turn({ ...deps, signal: stop.signal }, req)
  } finally {
    clearInterval(checkIn)
    deps.signal.removeEventListener('abort', onAbort)
    await chatSvc.releaseTurn(db, userId, req.threadId, req.requestId).catch(() => {})
  }
}

async function turn(deps: TurnDeps, req: ChatRequest): Promise<void> {
  const { db, userId, emit, signal } = deps
  const now = deps.now ?? Date.now
  // A server that can't be read leaves the chat with Todo's own tools.
  const external = await deps.externalTools?.().catch((err: unknown) => {
    console.error('loading MCP servers failed', err)
    return undefined
  })
  const ctx: AssistantCtx = { db, userId, d1: deps.d1, external, signal }
  const settings = parseChatSettings(req)
  const typed = req.text?.trim() ?? ''
  const tool = (call: OpenCall, info: ChatToolInfo) =>
    emit({ type: 'tool', part: { type: 'tool', id: call.id, name: call.name, ...info } })

  let rows: ChatMessageRow[] = (await chatSvc.getThread(db, userId, req.threadId))?.messages ?? []
  const append = async (messages: chatSvc.NewChatMessage[]) => {
    const seq = (rows.at(-1)?.seq ?? -1) + 1
    rows = [...rows, ...(await chatSvc.appendMessages(db, userId, req.threadId, seq, messages, now()))]
  }
  const dropFrom = async (index: number) => {
    if (index >= rows.length) return
    await chatSvc.truncateThread(db, userId, req.threadId, rows[index].seq)
    rows = rows.slice(0, index)
  }
  // How the reply ended, on the last stored message, for a reply that has no
  // message of its own to say it on.
  const markEnded = async (ended: ChatReplyEnd) => {
    const last = rows.at(-1)
    if (!last) return
    const meta = { ...last.meta, ended }
    await chatSvc.setMessageMeta(db, userId, last.id, meta)
    rows = [...rows.slice(0, -1), { ...last, meta }]
  }
  // The calls the last reply left open get their results, in one user message
  // that comes first.
  const settleOpen = async (): Promise<{ results: ToolResult[]; tools: Record<string, ChatToolInfo> }> => {
    const infos = toolInfos(rows)
    const waiting = awaitsAnswer(rows)
    const results: ToolResult[] = []
    const tools: Record<string, ChatToolInfo> = {}
    for (const call of openCalls(rows)) {
      const { result, info } = await settle(ctx, call, infos.get(call.id), req, waiting)
      results.push(result)
      tools[call.id] = info
      tool(call, info)
    }
    return { results, tools }
  }

  // A retry of a request this thread already stored carries on from there
  // instead of storing it twice. `regenerate` answers the last message again:
  // after a finished reply that means dropping it first; after a turn that
  // broke off, carrying on from where it stopped.
  const resent = rows.some((r) => r.role === 'user' && r.meta?.requestId === req.requestId)
  const finished = rows.at(-1)?.role === 'assistant' && openCalls(rows).length === 0
  if (resent && !isInterrupted(rows)) {
    // It got there after all: the connection dropped as it finished.
    emit({ type: 'sync' })
    emit({ type: 'end', reason: 'done' })
    return
  }
  if (resent || (req.regenerate && !finished)) {
    if (!rows.length) throw new ChatRequestError('There is nothing to answer.')
    const { results, tools } = await settleOpen()
    if (results.length) await append([{ role: 'user', content: asStored(results), meta: { tools } }])
  } else if (req.regenerate) {
    const at = lastTypedIndex(rows)
    if (at === -1) throw new ChatRequestError('There is nothing to answer again.')
    // Keep the message and the note after it; the reply goes, unless it changed
    // something: writing it again would add the same task twice.
    const keep = rows[at + 1]?.role === 'system' ? at + 2 : at + 1
    const infos = toolInfos(rows)
    const changed = rows.slice(keep).some((r) =>
      r.content.some((b) => {
        const info = isToolUse(b) ? infos.get(String(b.id)) : undefined
        return !!info && (!!info.changed || info.status === 'approval')
      }),
    )
    if (changed) throw new ChatRequestError("That reply changed your tasks, so it can't be written again.")
    await dropFrom(keep)
  } else {
    if (req.approvals && !awaitsAnswer(rows)) {
      throw new ChatRequestError('Nothing is waiting on an answer anymore.')
    }
    const { results, tools } = await settleOpen()
    const meta = {
      ...(results.length ? { tools } : {}),
      requestId: req.requestId,
      ...(typed && req.quote ? { quote: req.quote } : {}),
    }
    if (typed) {
      // A note whose turn failed before Claude wrote anything can't stand in
      // front of another user message.
      if (rows.at(-1)?.role === 'system') await dropFrom(rows.length - 1)
      const notes = rows.filter((r) => r.role === 'system').map((r) => textOf(r.content))
      const projects = await listProjects(db, userId)
      const note = turnNote(
        { clock: req.clock, screen: req.screen, quote: req.quote, projects, permission: settings.permission },
        lastProjectList(notes),
      )
      await append([
        { role: 'user', content: asStored([...results, { type: 'text', text: typed }]), meta },
        { role: 'system', content: [{ type: 'text', text: note }] },
      ])
    } else if (results.length) {
      await append([{ role: 'user', content: asStored(results), meta }])
    } else {
      throw new ChatRequestError('There was nothing to answer.')
    }
  }

  // The reply's text blocks not stored yet. Each tool call stores the text
  // before it along with the call, so the order reads back as it streamed.
  let texts: string[] = []
  const flush = (): ChatStoredBlock[] => {
    const blocks = texts.filter((t) => t.trim()).map((text) => ({ type: 'text', text }))
    texts = []
    return blocks
  }
  // What the panel was last sent, so text after text gets a paragraph break.
  let lastSent: 'text' | 'tool' | null = null
  let freshText = false
  // Calls waiting on the user, by call id.
  const asked = new Map<string, OpenCall>()

  const model = deps.model(gatewayRequest(req.threadId, rows, settings, external), signal)

  const onCall = async (call: OpenCall) => {
    lastSent = 'tool'
    const policy = callPolicy(call.name, settings.permission)
    if (policy === 'ask') {
      // Stored waiting on the user. The next turn runs it, or tells the model
      // they said no.
      const labels = await confirmLabels(ctx, call.name, call.input)
      const info: ChatToolInfo = {
        status: 'approval',
        label: labels.ask,
        asked: labels.ask,
        destructive: CONFIRM_TOOLS.has(call.name),
        ...(labels.items?.length ? { items: labels.items } : {}),
      }
      await append([{ role: 'assistant', content: [...flush(), toolUse(call)], meta: { tools: { [call.id]: info } } }])
      tool(call, info)
      asked.set(call.id, call)
      await model.answer(call.id, { output: AWAITING_ANSWER })
      return
    }
    if (policy === 'refuse') {
      // Stored with its answer, so the conversation reads back the way it went.
      const labels = await confirmLabels(ctx, call.name, call.input)
      const info: ChatToolInfo = { status: 'declined', label: labels.declined }
      const result = errorResult(call.id, READ_ONLY_ANSWER)
      await append([
        { role: 'assistant', content: [...flush(), toolUse(call)], meta: { tools: { [call.id]: info } } },
        { role: 'user', content: asStored([result]), meta: { tools: { [call.id]: info } } },
      ])
      tool(call, info)
      await model.answer(call.id, { error: READ_ONLY_ANSWER })
      return
    }
    // A delete that runs without asking is still named before it runs: once
    // it's gone there's nothing left to look up.
    const named = CONFIRM_TOOLS.has(call.name) ? (await confirmLabels(ctx, call.name, call.input)).done : undefined
    // Stored as running before it runs: if the result never gets stored, the
    // call still counts as a change that may have happened.
    const running: ChatToolInfo = {
      status: 'running',
      label: runningLabel(call.name, call.input),
      ...(READ_ONLY_TOOLS.has(call.name) ? {} : { changed: true }),
    }
    await append([{ role: 'assistant', content: [...flush(), toolUse(call)], meta: { tools: { [call.id]: running } } }])
    tool(call, running)
    const { result, info } = await runCall(ctx, call, named)
    await append([{ role: 'user', content: asStored([result]), meta: { tools: { [call.id]: info } } }])
    tool(call, info)
    await model.answer(call.id, result.is_error ? { error: result.content } : { output: result.content })
  }

  // How the reply ended early: what it wrote so far is kept.
  const endEarly = async (ended: ChatReplyEnd) => {
    const content = flush()
    if (content.length) await append([{ role: 'assistant', content, meta: { ended } }])
    else await markEnded(ended)
    emit({ type: 'end', reason: ended })
  }

  try {
    for await (const chunk of model.chunks) {
      if (chunk.type === 'text-start') {
        texts.push('')
        freshText = true
      } else if (chunk.type === 'text-delta' && typeof chunk.delta === 'string' && chunk.delta) {
        if (!texts.length) texts.push('')
        if (freshText && lastSent === 'text') emit({ type: 'text', delta: '\n\n' })
        freshText = false
        lastSent = 'text'
        texts[texts.length - 1] += chunk.delta
        emit({ type: 'text', delta: chunk.delta })
      } else if (chunk.type === 'tool-input-available') {
        await onCall({ id: String(chunk.toolCallId), name: String(chunk.toolName), input: chunk.input ?? {} })
      } else if (chunk.type === 'tool-output-error' && asked.has(String(chunk.toolCallId))) {
        // The gateway turned a delete's arguments away before it reached the
        // app, and the model heard so: it isn't waiting on the user anymore.
        const call = asked.get(String(chunk.toolCallId))!
        asked.delete(call.id)
        const { result, info } = failed(call.id, String(chunk.errorText ?? ''), call)
        await append([{ role: 'user', content: asStored([result]), meta: { tools: { [call.id]: info } } }])
        tool(call, info)
      } else if (chunk.type === 'error') {
        const text = String(chunk.errorText ?? 'The gateway stream failed')
        if (isStepLimit(text)) return await endEarly('limit')
        throw new GatewayError('failed', text)
      }
    }
  } catch (err) {
    if (!signal.aborted) throw err
    return await endEarly('stopped')
  }
  if (signal.aborted) return await endEarly('stopped')

  // The reply is done. One that ended on a tool's result still gets a message
  // of its own, so it doesn't read back as broken off.
  const content = flush()
  if (content.length || rows.at(-1)?.role !== 'assistant') await append([{ role: 'assistant', content }])
  emit({ type: 'end', reason: asked.size ? 'approval' : 'done' })
}
