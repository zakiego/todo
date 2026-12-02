// A stand-in for the AI gateway that plays back scripted turns through the
// same stream interface: text a word at a time, and tool calls that wait for
// the Worker's answer the way the gateway's do. The tests script it exactly.
// In development it can answer the chat panel without a gateway key
// (CHAT_FAKE_MODEL=1 in .dev.vars): "add <title>" adds a task ("add a and b"
// adds two), "delete <task id>" asks to delete one, "agenda" reads the day,
// "tidy" capitalises the lines of a notebook selection in place, and anything
// else gets a canned Markdown reply.
import type { ChatModel, GatewayChunk, GatewayRequest, ToolAnswer } from './gateway'

export type ScriptStep =
  | { type: 'text'; text: string | ((answers: ToolAnswer[]) => string) }
  | { type: 'tool'; id: string; name: string; input: unknown }

export interface ScriptedTurn {
  steps: ScriptStep[]
  /** Ends the stream with this error instead of finishing. */
  error?: string
  /** Wait this long before each word of text, in ms. */
  delay?: number
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'))
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new Error('aborted'))
      },
      { once: true },
    )
  })
}

/** Plays one turn: its chunks, and the answers its tool calls got, by call id. */
export function playTurn(turn: ScriptedTurn, signal: AbortSignal, answers: Map<string, ToolAnswer>) {
  const waiting = new Map<string, (answer: ToolAnswer) => void>()
  async function* chunks(): AsyncGenerator<GatewayChunk> {
    const got: ToolAnswer[] = []
    yield { type: 'start' }
    for (const [index, step] of turn.steps.entries()) {
      if (signal.aborted) throw new Error('aborted')
      if (step.type === 'text') {
        const id = String(index)
        const text = typeof step.text === 'function' ? step.text(got) : step.text
        yield { type: 'text-start', id }
        for (const word of text.split(/(?<=\s)/)) {
          if (turn.delay) await sleep(turn.delay, signal)
          else if (signal.aborted) throw new Error('aborted')
          yield { type: 'text-delta', id, delta: word }
        }
        yield { type: 'text-end', id }
      } else {
        const answered = new Promise<ToolAnswer>((resolve) => waiting.set(step.id, resolve))
        yield { type: 'tool-input-available', toolCallId: step.id, toolName: step.name, input: step.input, dynamic: true }
        got.push(await answered)
      }
    }
    if (turn.error) {
      yield { type: 'error', errorText: turn.error }
      return
    }
    yield { type: 'finish', finishReason: 'stop' }
  }
  return {
    chunks: chunks(),
    async answer(toolCallId: string, answer: ToolAnswer) {
      answers.set(toolCallId, answer)
      waiting.get(toolCallId)?.(answer)
    },
  }
}

/** A model that answers each request with the next scripted turn. */
export function scriptedModel(
  turns: ScriptedTurn[],
): ChatModel & { requests: GatewayRequest[]; answers: Map<string, ToolAnswer> } {
  const requests: GatewayRequest[] = []
  const answers = new Map<string, ToolAnswer>()
  const model: ChatModel = (request, signal) => {
    requests.push(structuredClone(request))
    const turn = turns.shift()
    if (!turn) throw new Error('scriptedModel: no turn left')
    return playTurn(turn, signal, answers)
  }
  return Object.assign(model, { requests, answers })
}

let toolSeq = 0

/** The text of a message's text parts. */
const textOf = (request: GatewayRequest) =>
  (request.messages.at(-1)?.parts ?? [])
    .flatMap((p) => (p.type === 'text' ? [p.text] : []))
    .join('')
    .replace(/<context>[\s\S]*<\/context>/, '')
    .trim()

/** The <context> note on the last message. */
const contextOf = (request: GatewayRequest) =>
  (request.messages.at(-1)?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')

// The development stand-in's whole repertoire.
function planTurn(request: GatewayRequest): ScriptedTurn {
  const delay = 30
  const typed = textOf(request)
  const id = `toolu_fake_${++toolSeq}`
  const after = (answers: ToolAnswer[]) => {
    const failed = answers.find((a) => 'error' in a)
    if (failed && 'error' in failed) return `That didn't go through: ${failed.error}`
    const first = answers[0]
    if (first && 'output' in first && first.output.startsWith('Not run yet')) return 'Waiting on your answer.'
    let titles: string[] = []
    try {
      const value = JSON.parse(first && 'output' in first ? first.output : 'null') as {
        today?: { title: string }[]
        overdue?: { title: string }[]
      } | null
      titles = [...(value?.overdue ?? []), ...(value?.today ?? [])].map((t) => t.title).slice(0, 5)
    } catch {
      // Not an agenda: nothing to list.
    }
    return titles.length ? `Here's what's on your plate:\n\n${titles.map((t) => `- **${t}**`).join('\n')}` : 'Done. Anything else?'
  }
  if (typed.startsWith('[Result of')) return { steps: [{ type: 'text', text: 'Done.' }], delay }
  const add = /^add\s+(.+)/i.exec(typed)
  if (add) {
    // "add milk and eggs" adds each, one call apiece.
    const titles = add[1].split(/\s+and\s+/i)
    return {
      steps: [
        ...titles.map((title, i) => ({
          type: 'tool' as const,
          id: `${id}_${i}`,
          name: 'create_task',
          input: { title, projectId: null },
        })),
        { type: 'text', text: after },
      ],
      delay,
    }
  }
  const del = /^delete\s+(task_\w+)/i.exec(typed)
  if (del) return { steps: [{ type: 'tool', id, name: 'delete_task', input: { id: del[1] } }, { type: 'text', text: after }], delay }
  // "tidy" (or "rapikan") with a selection from a notebook: capitalises
  // each line of it, in place, the way a real model would edit just that part.
  const picked = /Selected: the user selected this on the notebook “[^”]*” \(id (nb_\w+)\)[^\n]*\n"""\n([\s\S]*?)\n"""/.exec(contextOf(request))
  if (/^(tidy|rapikan)\b/i.test(typed) && picked) {
    const [, notebookId, find] = picked
    const replace = find.replace(/^(\s*(?:[-*]|\d+\.)?\s*(?:\[.\]\s*)?)(\p{Ll})/gmu, (_, lead: string, c: string) => lead + c.toUpperCase())
    return {
      steps: [{ type: 'tool', id, name: 'update_notebook', input: { id: notebookId, edits: [{ find, replace }] } }, { type: 'text', text: after }],
      delay,
    }
  }
  if (/^(agenda|today)\b/i.test(typed)) {
    return { steps: [{ type: 'tool', id, name: 'agenda', input: {} }, { type: 'text', text: after }], delay }
  }
  return {
    steps: [
      {
        type: 'text',
        text:
          `This is the **development stand-in** for \`${request.model}\` at ${request.effort} effort, not Claude. ` +
          `You said:\n\n> ${typed.replace(/\n/g, '\n> ')}\n\n` +
          'Try `add <title>`, `delete <task id>`, `agenda`, or `tidy` with notebook text selected. Set `GATEWAY_KEY` for real answers.',
      },
    ],
    delay,
  }
}

export function fakeModel(): ChatModel {
  return (request, signal) => playTurn(planTurn(request), signal, new Map())
}
