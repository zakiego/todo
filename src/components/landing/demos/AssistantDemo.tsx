import { ArrowUp, CircleCheck, PartyPopper } from 'lucide-react'
import type { Act } from '../stageshow/act'
import { Collapse } from '../stageshow/motion/Collapse'
import { Count } from '../stageshow/motion/Count'
import { Roll } from '../stageshow/motion/Roll'
import { States } from '../stageshow/motion/States'
import { Stream } from '../stageshow/motion/Stream'
import { Spinner } from '../stageshow/parts/Spinner'
import { Stage } from '../stageshow/stage'
import { Bar, Text, Window } from '../stageshow/window'
import { Section, TaskRow } from './parts'
import './look-todo.css'
import './assistant.css'

// The assistant at work: a request is typed into the chat docked beside
// Today and sent, the tool call runs ("Updating 3 tasks"), the three rows
// leave the list one after another as it does, Today empties into its "All
// clear" state, and the answer streams in. What the system does, so the only
// cursor is the caret. Plays once; the poster is the payoff.
//
// On a phone the window becomes one card: Today on top, the conversation
// under it, so the list emptying is still the payoff.
//
// Real strings: the request, the tool label, the answer, the three tasks,
// the empty state, the week's first task.

const ASK = 'Move everything left today to tomorrow at 9am'
// A no-break space keeps "9:00 AM" on one line
const ANSWER = 'I moved all three to tomorrow at 9:00 AM, so the rest of your day is clear.'
const WORDS = ANSWER.split(' ').length
const TASKS = ['Draft the Q4 plan', 'Call the plumber', 'Buy printer ink']

type S = { draft: string; typing: boolean; sent: boolean; tool: 'idle' | 'running' | 'done'; moved: number; clear: boolean; words: number }

const initial: S = { draft: '', typing: false, sent: false, tool: 'idle', moved: 0, clear: false, words: 0 }
const poster: S = { draft: '', typing: false, sent: true, tool: 'done', moved: 3, clear: true, words: WORDS }

async function script(a: Act<S>) {
  await a.wait(700)
  if (a.layout === 'wide') {
    a.mark('type')
    a.put({ typing: true })
    await a.type('draft', ASK, { interval: 30 })
    a.put({ typing: false })
    await a.wait(350)
  }
  a.mark('send')
  await a.set({ sent: true, draft: '' })
  await a.wait(650)
  a.mark('tool')
  await a.set({ tool: 'running' })
  await a.wait(650)
  for (let i = 1; i <= TASKS.length; i++) {
    // The empty state opens on the last row's clock, so the next section moves once
    a.put(i === TASKS.length ? { moved: i, clear: true } : { moved: i })
    await a.wait(240)
  }
  await a.wait(350)
  a.mark('done')
  await a.set({ tool: 'done' })
  await a.wait(550)
  a.mark('answer')
  for (let i = 1; i <= WORDS; i++) {
    a.put({ words: i })
    await a.wait(42)
  }
  await a.wait(2800)
}

function TodayList({ s }: { s: S }) {
  return (
    <Section label="Today" tone="var(--o-today)" count={<Count value={TASKS.length - s.moved} duration={400} />}>
      {TASKS.map((title, i) => (
        <Collapse key={title} open={s.moved <= i}>
          <TaskRow title={title} />
        </Collapse>
      ))}
      <Collapse open={s.clear}>
        <div className="oa-empty">
          <PartyPopper size={20} className="oa-empty__icon" />
          <Text className="oa-empty__title">All clear for today</Text>
        </div>
      </Collapse>
    </Section>
  )
}

function Conversation({ s, sent }: { s: S; sent: boolean }) {
  return (
    <>
      <Collapse open={sent} reveal="drop" from="below">
        <div className="oa-ask">
          <Text wrap>{ASK}</Text>
        </div>
      </Collapse>
      <Collapse open={s.tool !== 'idle'}>
        <div className="oa-trace">
          <States value={s.tool === 'done' ? 'done' : 'running'} states={{ running: <Spinner size={14} />, done: <CircleCheck size={14} /> }} className="oa-trace__icon" />
          <Roll className="oa-trace__label">{s.tool === 'done' ? 'Updated 3 tasks' : 'Updating 3 tasks'}</Roll>
        </div>
      </Collapse>
      <Collapse open={s.words > 0}>
        <Stream className="oa-answer" text={ANSWER} count={s.words} />
      </Collapse>
    </>
  )
}

export function AssistantDemo() {
  return (
    <Stage width={560} height={360} compact={{ below: 440, width: 358, height: 360 }} initial={initial} poster={poster} script={script} play="once" className="look-todo oa">
      {(s, _rect, layout) =>
        layout === 'wide' ? (
          <Window className="oa-win">
            <div className="oa-body">
              <div className="oa-list">
                <TodayList s={s} />
                {/* Week-level tasks stay put: they have no day to move */}
                <Section label="This week" tone="var(--o-later)">
                  <TaskRow title="Renew the car insurance" />
                  {[118, 92].map((w) => (
                    <div key={w} className="oa-filler">
                      <span className="oa-filler__ring" />
                      <Bar w={w} h={7} r={3.5} tone={2} />
                    </div>
                  ))}
                </Section>
              </div>
              <div className="oa-chat">
                <div className="oa-chat__head">
                  <span className="oa-chat__title">Assistant</span>
                </div>
                {/* Anchored to the composer, the way the panel is: older turns go up and out */}
                <div className="oa-thread">
                  <div className="oa-past">
                    <Bar w={150} h={28} r={14} tone={1} className="oa-past__q" />
                    <Bar w="88%" h={7} r={3.5} tone={2} />
                    <Bar w="64%" h={7} r={3.5} tone={2} />
                  </div>
                  <Conversation s={s} sent={s.sent} />
                </div>
                <div className="oa-composer" data-focus={!s.sent || undefined}>
                  <span className="oa-composer__text" data-typing={s.typing || undefined}>
                    {s.draft ? s.draft : <span className="oa-composer__placeholder">Ask about your tasks…</span>}
                    {!s.sent && <span className="oa-caret" data-solid={s.typing || undefined} />}
                  </span>
                  <span className="oa-send" data-ready={s.draft.length > 0 || undefined}>
                    <ArrowUp size={14} strokeWidth={2.5} />
                  </span>
                </div>
              </div>
            </div>
          </Window>
        ) : (
          <div className="oa-card">
            <div className="oa-card__list">
              <TodayList s={s} />
            </div>
            <div className="oa-card__chat">
              <span className="oa-chat__title">Assistant</span>
              {/* The phone crop opens on the request already sent */}
              <Conversation s={s} sent />
            </div>
          </div>
        )
      }
    </Stage>
  )
}
