// The assistant's turns, end to end against an in-memory database: the AI
// gateway is a scripted stand-in, the tools are the real MCP ones, and every
// message the turn stores is read back the way the next request and the panel
// read it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DB } from '@/db'
import * as schema from '@/db/schema'
import { applyChatEvent, type ChatEvent, type ChatMessage, type ChatRequest } from '@/lib/chat'
import type { Task } from '@/lib/types'
import { getThread } from '../services/chat'
import { createProject } from '../services/projects'
import { getTask } from '../services/tasks'
import { freshDb } from '../services/test-db'
import { describeError, runTurn, type ChatModel } from './agent'
import { scriptedModel, type ScriptedTurn } from './fake-model'
import { errorFromResponse, type GatewayMessage, type GatewayRequest } from './gateway'
import { isInterrupted, openCalls, toChatMessages, toGatewayMessages } from './history'
import { TOOLS_BY_NAME } from '../mcp/tools'

const USER = 'user_test'
const THREAD = 'chat_test'
const clock = { date: '2026-10-09', time: '15:42', timeZone: 'Asia/Makassar' }

let db: DB
let events: ChatEvent[]
beforeEach(async () => {
  db = freshDb()
  events = []
  await db.insert(schema.user).values({
    id: USER,
    name: 'Test',
    email: 'test@example.com',
    createdAt: new Date(0),
    updatedAt: new Date(0),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const say = (text: string): ScriptedTurn => ({ steps: [{ type: 'text', text }] })
const call = (id: string, name: string, input: unknown, then?: string): ScriptedTurn => ({
  steps: [{ type: 'tool', id, name, input }, ...(then ? [{ type: 'text' as const, text: then }] : [])],
})

// Each request has its own id, as the panel's do; a test that resends one
// passes the id it wants.
let requests = 0
// Confirm deletes unless a test says otherwise: most of these are about what
// waits on the user, which the default (full access) never does.
function turn(model: ChatModel, req: Partial<ChatRequest>, signal = new AbortController().signal) {
  return runTurn(
    { db, d1: undefined as never, userId: USER, model, emit: (e) => events.push(e), signal, now: () => 1_000_000 },
    { threadId: THREAD, requestId: `req_${++requests}`, clock, permission: 'deletes', ...req },
  )
}

const stored = async () => (await getThread(db, USER, THREAD))!.messages
const callTool = (name: string, args: unknown) =>
  TOOLS_BY_NAME.get(name)!.handler({ db, userId: USER, d1: undefined as never }, args)
const textOf = (m: GatewayMessage | undefined) => (m?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
const lastText = (r: GatewayRequest) => textOf(r.messages.at(-1))

describe('a turn', () => {
  it('answers a message and stores it with a note on the date and projects', async () => {
    await createProject(db, USER, { name: 'Work' })
    const model = scriptedModel([say('Hi! **Nothing** due today.')])
    await turn(model, { text: '  What is due today?  ', screen: 'the Today screen' })

    expect(events.at(-1)).toEqual({ type: 'end', reason: 'done' })
    const text = events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('')
    expect(text).toBe('Hi! **Nothing** due today.')

    const rows = await stored()
    expect(rows.map((r) => r.role)).toEqual(['user', 'system', 'assistant'])
    expect(rows[0].content).toEqual([{ type: 'text', text: 'What is due today?' }])
    const note = String(rows[1].content[0].text)
    expect(note).toContain('Now: Friday 2026-10-09, 15:42 (Asia/Makassar)')
    expect(note).toContain('This week runs Monday 2026-10-05 to Sunday 2026-10-11.')
    expect(note).toContain('On screen: the Today screen.')
    expect(note).toMatch(/Projects:\n- Inbox \(projectId null\)\n- Work \(id proj_\w+\)/)

    // The gateway got one user message: what they typed, then the note.
    const [request] = model.requests
    expect(request).toMatchObject({ id: THREAD, effort: 'low' })
    expect(request.messages.map((m) => m.role)).toEqual(['user'])
    expect(lastText(request)).toMatch(/^What is due today\?\n<context>\nNow: Friday/)
    expect(request.tools.find((t) => t.name === 'delete_task')?.description).toContain('confirm')
    const [thread] = await db.select().from(schema.chatThreads)
    expect(thread.title).toBe('What is due today?')
  })

  it('tells the model what the user selected, and keeps it on their message', async () => {
    const model = scriptedModel([say('Tidied.')])
    const quote = { source: 'the notebook “Week” (id nb_week)', text: '- call budi\n- draft notes' }
    await turn(model, { text: 'rapikan', screen: 'the notebook “Week” (id nb_week)', quote })

    const rows = await stored()
    expect(rows[0].meta?.quote).toEqual(quote)
    const note = String(rows[1].content[0].text)
    expect(note).toContain('On screen: the notebook “Week” (id nb_week).')
    expect(note).toContain('Selected: the user selected this on the notebook “Week” (id nb_week)')
    expect(note).toContain('"""\n- call budi\n- draft notes\n"""')
    expect(lastText(model.requests[0])).toMatch(/^rapikan\n<context>\n[\s\S]*- call budi/)
    expect(toChatMessages(rows)[0]).toMatchObject({ role: 'user', quote })
  })

  it('runs a tool, answers the gateway and shows its chip', async () => {
    const model = scriptedModel([call('t1', 'create_task', { title: 'Buy milk', projectId: null }, 'Added it.')])
    await turn(model, { text: 'add buy milk' })

    const chips = events.flatMap((e) => (e.type === 'tool' ? [e.part] : []))
    expect(chips.map((c) => [c.status, c.label])).toEqual([
      ['running', 'Adding “Buy milk”'],
      ['done', 'Added “Buy milk”'],
    ])
    const done = chips.at(-1)!
    expect(done.changed).toBe(true)
    const task = await getTask(db, USER, done.taskIds![0])
    expect(task?.title).toBe('Buy milk')

    // The gateway got the result as the call's answer.
    const answer = model.answers.get('t1')!
    expect('output' in answer && JSON.parse(answer.output)).toMatchObject({ title: 'Buy milk' })

    // Read back, the reply is one message: the chip, then the text.
    const messages = toChatMessages(await stored())
    expect(messages).toHaveLength(2)
    expect(messages[1].parts).toEqual([
      expect.objectContaining({ type: 'tool', status: 'done', label: 'Added “Buy milk”', changed: true }),
      { type: 'text', text: 'Added it.' },
    ])
  })

  it('answers a failed tool call with its error instead of stopping', async () => {
    const model = scriptedModel([call('t1', 'update_task', { id: 'task_nope', title: 'x' }, 'That task is gone.')])
    await turn(model, { text: 'rename it' })
    const answer = model.answers.get('t1')!
    expect('error' in answer && answer.error).toMatch(/^Error: /)
    expect(events.filter((e) => e.type === 'tool').at(-1)).toMatchObject({ part: { status: 'error' } })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'done' })
  })

  it('asks before deleting, then deletes once the user says yes', async () => {
    const task = (await callTool('create_task', { title: 'Old idea', projectId: null })) as Task
    const model = scriptedModel([call('d1', 'delete_task', { id: task.id }, 'Confirm above.'), say('Deleted.')])

    await turn(model, { text: 'delete the old idea' })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'approval' })
    expect(events.filter((e) => e.type === 'tool').at(-1)).toMatchObject({
      part: { id: 'd1', status: 'approval', label: 'Delete “Old idea”' },
    })
    // The model heard it's waiting, and nothing was deleted.
    expect(model.answers.get('d1')).toMatchObject({ output: expect.stringMatching(/^Not run yet/) })
    expect(await getTask(db, USER, task.id)).not.toBeNull()
    // The panel, opened again, still shows the question.
    const waiting = await stored()
    expect(toChatMessages(waiting)[1].parts[0]).toMatchObject({ status: 'approval' })
    expect(isInterrupted(waiting)).toBe(false)

    events = []
    await turn(model, { approvals: { d1: true } })
    expect(await getTask(db, USER, task.id)).toBeNull()
    expect(events[0]).toMatchObject({ type: 'tool', part: { id: 'd1', status: 'done', label: 'Deleted “Old idea”' } })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'done' })
    expect(toChatMessages(await stored())[1].parts).toEqual([
      expect.objectContaining({ status: 'done', label: 'Deleted “Old idea”', changed: true }),
      { type: 'text', text: 'Confirm above.\n\nDeleted.' },
    ])
    // The model hears how it went, as the next user message, one past the reply
    // it gave, so the gateway can carry on its session.
    const next = model.requests[1]
    expect(next.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(lastText(next)).toMatch(/^\[Result of delete_task \(call d1\): /)
  })

  it('keeps the task when the user says no', async () => {
    const task = (await callTool('create_task', { title: 'Keep me', projectId: null })) as Task
    const model = scriptedModel([call('d1', 'delete_task', { id: task.id }), say('Okay, kept it.')])
    await turn(model, { text: 'delete it' })
    await turn(model, { approvals: { d1: false } })

    expect(await getTask(db, USER, task.id)).not.toBeNull()
    expect(lastText(model.requests[1])).toBe(
      '[Result of delete_task (call d1), failed: The user said no, so nothing was deleted.]',
    )
    expect(events.find((e) => e.type === 'tool' && e.part.status === 'declined')).toMatchObject({
      part: { label: 'Kept “Keep me”' },
    })
  })

  it('takes a new message as a no, in the same user message as the answer', async () => {
    const task = (await callTool('create_task', { title: 'Maybe', projectId: null })) as Task
    const model = scriptedModel([call('d1', 'delete_task', { id: task.id }), say('Sure, what next?')])
    await turn(model, { text: 'delete it' })
    await turn(model, { text: 'actually, never mind' })

    expect(await getTask(db, USER, task.id)).not.toBeNull()
    const rows = await stored()
    expect(rows.map((r) => r.role)).toEqual(['user', 'system', 'assistant', 'user', 'system', 'assistant'])
    expect(rows[3].content.map((b) => b.type)).toEqual(['tool_result', 'text'])
    expect(lastText(model.requests[1])).toMatch(/didn't confirm[\s\S]*\n\nactually, never mind\n<context>/)
    // A stale answer afterwards is refused.
    await expect(turn(model, { approvals: { d1: true } })).rejects.toThrow('Nothing is waiting')
  })

  it('writes a reply again, but not one that changed tasks', async () => {
    const model = scriptedModel([say('First try.'), say('Second try.')])
    await turn(model, { text: 'hello' })
    await turn(model, { regenerate: true })
    expect(model.requests[1].messages.map((m) => m.role)).toEqual(['user'])
    const messages = toChatMessages(await stored())
    expect(messages.map((m) => m.parts)).toEqual([
      [{ type: 'text', text: 'hello' }],
      [{ type: 'text', text: 'Second try.' }],
    ])

    const busy = scriptedModel([call('t1', 'create_task', { title: 'X', projectId: null }, 'Added.')])
    await turn(busy, { text: 'add x' })
    await expect(turn(busy, { regenerate: true })).rejects.toThrow("can't be written again")
  })

  it('keeps what was written when the user stops the reply', async () => {
    const stop = new AbortController()
    await runTurn(
      {
        db,
        d1: undefined as never,
        userId: USER,
        model: scriptedModel([say('One two three four')]),
        // Stop after the second word reaches the panel.
        emit: (e) => {
          events.push(e)
          if (e.type === 'text' && e.delta.startsWith('two')) stop.abort()
        },
        signal: stop.signal,
      },
      { threadId: THREAD, requestId: 'req_test', clock, text: 'count' },
    )

    expect(events.at(-1)).toEqual({ type: 'end', reason: 'stopped' })
    const rows = await stored()
    expect(rows.at(-1)).toMatchObject({ role: 'assistant', meta: { ended: 'stopped' } })
    expect(rows.at(-1)!.content).toEqual([{ type: 'text', text: 'One two ' }])
  })

  it('gives the project list again only when it changes', async () => {
    const model = scriptedModel([say('a'), say('b'), say('c')])
    await turn(model, { text: 'one' })
    await turn(model, { text: 'two' })
    await createProject(db, USER, { name: 'New' })
    await turn(model, { text: 'three' })
    const notes = (await stored()).filter((r) => r.role === 'system').map((r) => String(r.content[0].text))
    expect(notes.map((n) => n.includes('Projects:'))).toEqual([true, false, true])
    expect(notes[2]).toContain('- New (id ')
    // One message more than the last request plus its reply, each time.
    expect(model.requests.map((r) => r.messages.length)).toEqual([1, 3, 5])
  })

  it('carries on from a turn that broke off after its tools ran', async () => {
    const model = scriptedModel([{ ...call('t1', 'create_task', { title: 'Once', projectId: null }), error: 'overloaded' }])
    await expect(turn(model, { text: 'add once' })).rejects.toThrow('overloaded')
    const rows = await stored()
    expect(rows.map((r) => r.role)).toEqual(['user', 'system', 'assistant', 'user'])
    expect(isInterrupted(rows)).toBe(true)

    // A retry picks up from the tool result instead of adding the task again.
    const retry = scriptedModel([say('Added it.')])
    await turn(retry, { regenerate: true })
    expect(retry.requests[0].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(lastText(retry.requests[0])).toMatch(/^\[Result of create_task \(call t1\): /)
    expect(await callTool('list_tasks', {})).toHaveLength(1)
  })

  it('drops a note whose turn failed, so the next message can follow', async () => {
    const failing: ChatModel = () => {
      throw new Error('overloaded')
    }
    await expect(turn(failing, { text: 'first' })).rejects.toThrow('overloaded')
    await turn(scriptedModel([say('ok')]), { text: 'second' })
    const rows = await stored()
    expect(rows.map((r) => r.role)).toEqual(['user', 'user', 'system', 'assistant'])
  })

  it('ends a reply that hit the step limit as cut short, keeping its text', async () => {
    const model = scriptedModel([{ steps: [{ type: 'text', text: 'Working on it' }], error: 'Turn ended: error_max_turns' }])
    await turn(model, { text: 'do lots' })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'limit' })
    expect(toChatMessages(await stored())[1]).toMatchObject({ ended: 'limit', parts: [{ type: 'text', text: 'Working on it' }] })
  })

  it('streams events the panel can apply to build the same reply it reads back later', async () => {
    const model = scriptedModel([
      {
        steps: [
          { type: 'text', text: 'Let me add it.' },
          { type: 'tool', id: 't1', name: 'create_task', input: { title: 'Tea', projectId: null } },
          { type: 'text', text: 'Done.' },
          { type: 'text', text: 'Anything else?' },
        ],
      },
    ])
    let live: ChatMessage[] = [
      { id: 'u', role: 'user', parts: [{ type: 'text', text: 'add tea' }] },
      { id: 'a', role: 'assistant', parts: [] },
    ]
    const emitted: ChatEvent[] = []
    await runTurn(
      { db, d1: undefined as never, userId: USER, model, emit: (e) => emitted.push(e), signal: new AbortController().signal },
      { threadId: THREAD, requestId: 'req_test', clock, text: 'add tea' },
    )
    for (const e of emitted) live = applyChatEvent(live, e)
    const later = toChatMessages(await stored())
    expect(live.map((m) => m.parts)).toEqual(later.map((m) => m.parts))
  })
})

describe('a turn that broke off', () => {
  const failing: ChatModel = () => {
    throw new Error('overloaded')
  }

  it('is carried on by sending the same request again, which is not stored twice', async () => {
    await expect(turn(failing, { text: 'hello', requestId: 'req_hello' })).rejects.toThrow('overloaded')
    expect(isInterrupted(await stored())).toBe(true)

    await turn(scriptedModel([say('Hi!')]), { text: 'hello', requestId: 'req_hello' })
    const rows = await stored()
    expect(rows.map((r) => r.role)).toEqual(['user', 'system', 'assistant'])
    expect(isInterrupted(rows)).toBe(false)
    expect(toChatMessages(rows)[0]).toMatchObject({ requestId: 'req_hello' })
  })

  it('says to load the conversation again when the request it resends had finished', async () => {
    await turn(scriptedModel([say('Done.')]), { text: 'hello', requestId: 'req_hello' })
    events = []
    const model = scriptedModel([])
    await turn(model, { text: 'hello', requestId: 'req_hello' })
    expect(events).toEqual([{ type: 'sync' }, { type: 'end', reason: 'done' }])
    expect(model.requests).toHaveLength(0)
    expect(await stored()).toHaveLength(3)
  })

  it('stores tool calls as running before they run, so a lost result still counts as a change', async () => {
    await expect(
      turn(scriptedModel([{ ...call('t1', 'create_task', { title: 'Once', projectId: null }), error: 'overloaded' }]), {
        text: 'add once',
      }),
    ).rejects.toThrow('overloaded')
    const rows = await stored()
    expect(rows[2].meta?.tools?.t1).toMatchObject({ status: 'running', changed: true })
    expect(rows[3].meta?.tools?.t1).toMatchObject({ status: 'done', changed: true })
  })

  it('tells the model a call cut off mid-run may have happened', async () => {
    const task = (await callTool('create_task', { title: 'Half', projectId: null })) as Task
    // A reply whose call never got its result, as a dying Worker leaves it.
    await turn(scriptedModel([say('ok')]), { text: 'hi' })
    const { appendMessages } = await import('../services/chat')
    const rows = await stored()
    await appendMessages(db, USER, THREAD, rows.length, [
      { role: 'user', content: [{ type: 'text', text: 'rename it' }], meta: { requestId: 'req_cut' } },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'cut', name: 'update_task', input: { id: task.id, title: 'Whole' } }],
        meta: { tools: { cut: { status: 'running', label: 'Updating a task', changed: true } } },
      },
    ])
    expect(isInterrupted(await stored())).toBe(true)
    const model = scriptedModel([say('Let me check.')])
    await turn(model, { regenerate: true })
    expect(lastText(model.requests[0])).toMatch(/^\[Result of update_task \(call cut\), failed: .*may or may not have taken effect/)
  })
})

describe('a delete waiting on the user', () => {
  it('runs the calls beside it straight away', async () => {
    const task = (await callTool('create_task', { title: 'Old', projectId: null })) as Task
    const model = scriptedModel([
      {
        steps: [
          { type: 'tool', id: 'd1', name: 'delete_task', input: { id: task.id } },
          { type: 'tool', id: 'c1', name: 'create_task', input: { title: 'New', projectId: null } },
        ],
      },
      say('Swapped.'),
    ])
    await turn(model, { text: 'replace old with new' })
    expect(toChatMessages(await stored())[1].parts).toEqual([
      expect.objectContaining({ id: 'd1', status: 'approval' }),
      expect.objectContaining({ id: 'c1', status: 'done' }),
    ])
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'approval' })

    await turn(model, { approvals: { d1: true } })
    expect(await getTask(db, USER, task.id)).toBeNull()
    const titles = ((await callTool('list_tasks', {})) as Task[]).map((t) => t.title)
    expect(titles).toEqual(['New'])
  })

  it('lets a reply be written again once its delete was turned down', async () => {
    const task = (await callTool('create_task', { title: 'Keep', projectId: null })) as Task
    const model = scriptedModel([call('d1', 'delete_task', { id: task.id }), say('Kept it.'), say('Again.')])
    await turn(model, { text: 'delete it' })
    await turn(model, { approvals: { d1: false } })
    await turn(model, { regenerate: true })
    const last = toChatMessages(await stored()).at(-1)!
    expect(last.parts.at(-1)).toEqual({ type: 'text', text: 'Again.' })
  })

  it('stops waiting on a delete the gateway turned away', async () => {
    const task = (await callTool('create_task', { title: 'Odd', projectId: null })) as Task
    const model: ChatModel = () => ({
      chunks: (async function* () {
        yield { type: 'tool-input-available', toolCallId: 'd1', toolName: 'delete_task', input: { id: task.id } }
        yield { type: 'tool-output-error', toolCallId: 'd1', errorText: 'Invalid arguments' }
        yield { type: 'finish' }
      })(),
      answer: async () => {},
    })
    await turn(model, { text: 'delete it' })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'done' })
    const rows = await stored()
    expect(isInterrupted(rows)).toBe(false)
    expect(toChatMessages(rows)[1].parts[0]).toMatchObject({ id: 'd1', status: 'error' })
    await expect(turn(model, { approvals: { d1: true } })).rejects.toThrow('Nothing is waiting')
    expect(await getTask(db, USER, task.id)).not.toBeNull()
  })
})

describe('the panel settings', () => {
  it('asks the gateway for the model and effort picked, and tells the model the permission', async () => {
    const model = scriptedModel([say('Hi.')])
    await turn(model, { text: 'hello', model: 'claude-fable-5-1', effort: 'high', permission: 'auto' })
    expect(model.requests[0]).toMatchObject({ model: 'claude-fable-5-1', effort: 'high' })
    expect(lastText(model.requests[0])).toContain('Permission: full access.')
  })

  it('falls back to the defaults for a request without them', async () => {
    const model = scriptedModel([say('Hi.')])
    await turn(model, { text: 'hello', permission: undefined })
    expect(model.requests[0]).toMatchObject({ model: 'claude-opus-5-5', effort: 'low' })
    expect(lastText(model.requests[0])).toContain('Permission: full access.')
  })

  it('turns a change down while the chat is read only, and reads still run', async () => {
    const model = scriptedModel([
      {
        steps: [
          { type: 'tool', id: 'r1', name: 'list_tasks', input: {} },
          { type: 'tool', id: 't1', name: 'create_task', input: { title: 'Buy milk', projectId: null } },
          { type: 'text', text: "I can't add it while the chat is read only." },
        ],
      },
    ])
    await turn(model, { text: 'add buy milk', permission: 'read' })

    expect(await callTool('list_tasks', {})).toEqual([])
    expect(model.answers.get('r1')).toHaveProperty('output')
    const answer = model.answers.get('t1')!
    expect('error' in answer && answer.error).toMatch(/read only/)
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'done' })
    // Read back, the call is stored with its answer and its chip.
    const rows = await stored()
    expect(openCalls(rows)).toEqual([])
    expect(toChatMessages(rows)[1].parts).toContainEqual(
      expect.objectContaining({ type: 'tool', status: 'declined', label: "Didn't add “Buy milk”" }),
    )
  })

  it('asks before any change when the chat asks for changes, and runs it on a yes', async () => {
    const model = scriptedModel([
      call('t1', 'create_task', { title: 'Buy milk', projectId: null }),
      say('Added it.'),
    ])
    await turn(model, { text: 'add buy milk', permission: 'ask' })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'approval' })
    expect(events.find((e) => e.type === 'tool')).toMatchObject({ part: { status: 'approval', label: 'Add “Buy milk”', destructive: false } })
    expect(await callTool('list_tasks', {})).toEqual([])

    await turn(model, { approvals: { t1: true }, permission: 'ask' })
    const tasks = (await callTool('list_tasks', {})) as Task[]
    expect(tasks.map((t) => t.title)).toEqual(['Buy milk'])
    expect(events.filter((e) => e.type === 'tool').at(-1)).toMatchObject({
      part: { status: 'done', label: 'Added “Buy milk”', changed: true, asked: 'Add “Buy milk”', destructive: false },
    })
  })

  it('asks before attaching a link while confirming deletes, and only fetches it on a yes', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('<title>Example read</title>', { headers: { 'content-type': 'text/html' } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const task = (await callTool('create_task', { title: 'Read later', projectId: null })) as Task
    const url = 'https://example.com/read'
    const model = scriptedModel([call('l1', 'add_task_link', { taskId: task.id, url }), say('Attached.')])

    await turn(model, { text: 'attach that link' })
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'approval' })
    expect(events.find((e) => e.type === 'tool')).toMatchObject({
      part: { status: 'approval', label: 'Attach a link to “Read later”', items: [url], destructive: false },
    })
    expect(fetchMock).not.toHaveBeenCalled()

    events = []
    await turn(model, { approvals: { l1: true } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe(url)
    expect(events[0]).toMatchObject({ type: 'tool', part: { status: 'done', label: 'Attached “Example read”' } })
  })

  it('names the task a change would touch, and says what was kept on a no', async () => {
    const task = (await callTool('create_task', { title: 'Call Bayu', projectId: null })) as Task
    const model = scriptedModel([call('u1', 'update_task', { id: task.id, title: 'Call Bayu back' }), say('Ok.')])
    await turn(model, { text: 'rename it', permission: 'ask' })
    expect(events.find((e) => e.type === 'tool')).toMatchObject({ part: { label: 'Update “Call Bayu”' } })

    await turn(model, { approvals: { u1: false } })
    expect((await getTask(db, USER, task.id))?.title).toBe('Call Bayu')
    expect(lastText(model.requests[1])).toContain('The user said no, so nothing changed.')
    expect(events.filter((e) => e.type === 'tool').at(-1)).toMatchObject({
      part: { status: 'declined', label: "Didn't update “Call Bayu”", asked: 'Update “Call Bayu”' },
    })
  })

  it('deletes without asking when the chat is set not to ask, naming what went', async () => {
    const task = (await callTool('create_task', { title: 'Old plan', projectId: null })) as Task
    const model = scriptedModel([call('d1', 'delete_task', { id: task.id }, 'Deleted.')])
    await turn(model, { text: 'delete it', permission: 'auto' })
    expect(await getTask(db, USER, task.id)).toBeNull()
    expect(events.at(-1)).toEqual({ type: 'end', reason: 'done' })
    expect(events.filter((e) => e.type === 'tool').at(-1)).toMatchObject({
      part: { status: 'done', label: 'Deleted “Old plan”' },
    })
  })
})

describe('how a reply ended', () => {
  it('is stored when the user stops it after its tools ran', async () => {
    const stop = new AbortController()
    await runTurn(
      {
        db,
        d1: undefined as never,
        userId: USER,
        model: scriptedModel([call('t1', 'agenda', {}, 'Here it is.')]),
        emit: (e) => {
          events.push(e)
          if (e.type === 'tool' && e.part.status === 'done') stop.abort()
        },
        signal: stop.signal,
      },
      { threadId: THREAD, requestId: 'req_stop', clock, text: 'agenda' },
    )
    const rows = await stored()
    expect(rows.at(-1)?.meta?.ended).toBe('stopped')
    expect(isInterrupted(rows)).toBe(false)
    expect(toChatMessages(rows)[1].ended).toBe('stopped')
  })

  it('reads as finished when it ended on a tool result with nothing more to say', async () => {
    await turn(scriptedModel([call('t1', 'agenda', {})]), { text: 'agenda' })
    expect(isInterrupted(await stored())).toBe(false)
  })
})

describe('toGatewayMessages', () => {
  it('folds a reply and its tool calls into one assistant message', async () => {
    const model = scriptedModel([call('t1', 'agenda', {}, 'Nothing today.'), say('ok')])
    await turn(model, { text: 'agenda' })
    await turn(model, { text: 'thanks' })
    const messages = toGatewayMessages(await stored())
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(messages[1].parts).toEqual([
      { type: 'dynamic-tool', toolCallId: 't1', toolName: 'agenda', state: 'input-available', input: {} },
      { type: 'text', text: 'Nothing today.' },
    ])
  })
})

describe('describeError', () => {
  it("says what the gateway objected to when it turns a request down", async () => {
    const res = new Response(JSON.stringify({ error: { message: 'tools: Too big' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
    const err = await errorFromResponse(res)
    expect(err.kind).toBe('rejected')
    expect(describeError(err)).toBe('The AI gateway turned the request down: tools: Too big')
  })
})
