import { describe, expect, it } from 'vitest'
import {
  applyChatEvent,
  canRegenerate,
  chatTitle,
  DEFAULT_CHAT_SETTINGS,
  parseChatSettings,
  pendingApprovals,
  replyBlocks,
  stepsSummary,
  type ChatEvent,
  type ChatMessage,
  type ChatToolPart,
} from './chat'
import { readChatEvents } from './chat-stream'

const user: ChatMessage = { id: 'u', role: 'user', parts: [{ type: 'text', text: 'hi' }] }
const reply = (parts: ChatMessage['parts'] = []): ChatMessage => ({ id: 'a', role: 'assistant', parts })
const chip = (over: Partial<ChatToolPart> = {}): ChatToolPart => ({
  type: 'tool',
  id: 't1',
  name: 'create_task',
  status: 'running',
  label: 'Adding “Tea”',
  ...over,
})

describe('applyChatEvent', () => {
  it('appends text to the reply, starting a new paragraph part after a chip', () => {
    let messages = [user, reply()]
    messages = applyChatEvent(messages, { type: 'text', delta: 'Let me ' })
    messages = applyChatEvent(messages, { type: 'text', delta: 'check.' })
    messages = applyChatEvent(messages, { type: 'tool', part: chip() })
    messages = applyChatEvent(messages, { type: 'text', delta: 'Done.' })
    expect(messages[1].parts).toEqual([{ type: 'text', text: 'Let me check.' }, chip(), { type: 'text', text: 'Done.' }])
    // The message the user wrote is the same object as before.
    expect(messages[0]).toBe(user)
  })

  it("replaces a chip where it is, even in an earlier reply", () => {
    const asking = reply([chip({ status: 'approval', label: 'Delete “Tea”' })])
    const messages = [user, asking, { ...user, id: 'u2' }, { ...reply(), id: 'a2' }]
    const next = applyChatEvent(messages, { type: 'tool', part: chip({ status: 'declined', label: 'Kept “Tea”' }) })
    expect(next[1].parts).toEqual([chip({ status: 'declined', label: 'Kept “Tea”' })])
    expect(next[3].parts).toEqual([])
  })

  it('marks how a reply ended', () => {
    expect(applyChatEvent([user, reply()], { type: 'end', reason: 'stopped' })[1].ended).toBe('stopped')
    expect(applyChatEvent([user, reply()], { type: 'end', reason: 'done' })[1].ended).toBeUndefined()
  })
})

describe('chat helpers', () => {
  it('titles a thread with its first message, on one line', () => {
    expect(chatTitle('  What is\n due today?  ')).toBe('What is due today?')
    expect(chatTitle('x'.repeat(80))).toBe(`${'x'.repeat(59)}…`)
  })

  it('finds the deletes waiting on the user', () => {
    expect(pendingApprovals(reply([chip({ status: 'approval' }), chip({ id: 't2' })]))).toHaveLength(1)
    expect(pendingApprovals(user)).toEqual([])
  })

  it('only writes a reply again when it changed nothing', () => {
    expect(canRegenerate(reply([{ type: 'text', text: 'hi' }, chip({ status: 'done' })]))).toBe(true)
    expect(canRegenerate(reply([chip({ status: 'done', changed: true })]))).toBe(false)
    expect(canRegenerate(reply([chip({ status: 'approval' })]))).toBe(false)
    expect(canRegenerate(user)).toBe(false)
  })
})

describe('readChatEvents', () => {
  const streamOf = (...chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(new TextEncoder().encode(c))
        controller.close()
      },
    })

  it('reads events split anywhere, skipping pings', async () => {
    const events: ChatEvent[] = []
    const body = streamOf('data: {"type":"text","de', 'lta":"Hi"}\n\n: ping\n\ndata: {"type":"end","reason":"done"}\n', '\n')
    for await (const e of readChatEvents(body)) events.push(e)
    expect(events).toEqual([
      { type: 'text', delta: 'Hi' },
      { type: 'end', reason: 'done' },
    ])
  })
})

describe('parseChatSettings', () => {
  it('keeps each setting it knows and drops the rest to its default', () => {
    expect(parseChatSettings({ model: 'claude-haiku-4-5', effort: 'max', permission: 'read' })).toEqual({
      model: 'claude-haiku-4-5',
      effort: 'max',
      permission: 'read',
    })
    expect(parseChatSettings({ model: 'gpt-9', effort: 'loud', permission: 'auto' })).toEqual({
      ...DEFAULT_CHAT_SETTINGS,
      permission: 'auto',
    })
    expect(parseChatSettings(null)).toEqual(DEFAULT_CHAT_SETTINGS)
  })
})

describe('replyBlocks', () => {
  const tool = (id: string, extra: Partial<ChatToolPart> = {}): ChatToolPart => ({
    type: 'tool',
    id,
    name: 'list_tasks',
    status: 'done',
    label: `Step ${id}`,
    ...extra,
  })

  it('folds runs of calls, breaks them at text, and gives each answered question a card', () => {
    const parts = [
      tool('a'),
      tool('b'),
      { type: 'text' as const, text: 'Hi' },
      tool('c', { asked: 'Delete “X”', label: 'Deleted “X”' }),
      tool('d'),
    ]
    expect(replyBlocks(parts, false).map((b) => b.kind)).toEqual(['steps', 'text', 'card', 'steps'])
  })

  it('puts every call still waiting on a yes in one card, where the first one is', () => {
    const parts = [tool('a', { status: 'approval' }), tool('b'), tool('c', { status: 'approval' })]
    const blocks = replyBlocks(parts, true)
    expect(blocks.map((b) => b.kind)).toEqual(['ask', 'steps'])
    expect(blocks[0].kind === 'ask' && blocks[0].asks.map((p) => p.id)).toEqual(['a', 'c'])
  })
})

describe('stepsSummary', () => {
  const step = (label: string, extra: Partial<ChatToolPart> = {}): ChatToolPart => ({
    type: 'tool',
    id: label,
    name: 'x',
    status: 'done',
    label,
    ...extra,
  })

  it('names the change, then how many more, else what it looked at', () => {
    expect(stepsSummary([step('Looked through 3 tasks'), step('Added “A”', { changed: true })])).toBe('Added “A”')
    expect(stepsSummary([step('Added “A”', { changed: true }), step('Added “B”', { changed: true })])).toBe(
      'Added “A” and 1 more',
    )
    expect(stepsSummary([step('Looked through 3 tasks'), step('Read “A”')])).toBe('Looked through 3 tasks')
  })
})
