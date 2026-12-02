import { useCallback, useState } from 'react'
import { CalendarDays, Clock, Flag, Hash, Inbox, Plus, RotateCcw, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Act } from '../stageshow/act'
import { Collapse } from '../stageshow/motion/Collapse'
import { Count } from '../stageshow/motion/Count'
import { useReducedMotion } from '../stageshow/reduced-motion'
import { Stage } from '../stageshow/stage'
import { Bar, Text, Window } from '../stageshow/window'
import { PrioFlag, ScreenHead, Section, Sidebar, TagPill, TaskRow } from './parts'
import './look-todo.css'
import './hero.css'

// Todo's hero: quick add on the Today screen. Beats: New task opens the
// editor; a task typed in plain words grows its chips as each phrase is read
// (Today, 7:00 PM, #family, High); Create files it at the top of Today with
// those fields; then an older task is ticked off and leaves the list. Plays
// once; the poster is the editor with all four chips, which tells the story
// on its own.
//
// Real strings: the typed task and its chips, the rows the story touches and
// their neighbors, the screen's title and date. Filler rows sit under the fade.

const DRAFT = 'Call mom today 7pm #family !high'

type Chip = { key: string; icon: typeof Clock; label: string; at: string }
// Each chip shows once the phrase that makes it is typed in full, as the real
// parser (src/lib/quick-parse.ts) labels it.
const CHIPS: Chip[] = [
  { key: 'date', icon: CalendarDays, label: 'Today', at: 'today' },
  { key: 'time', icon: Clock, label: '7:00 PM', at: '7pm' },
  { key: 'tag', icon: Hash, label: '#family', at: '#family' },
  { key: 'prio', icon: Flag, label: 'High', at: '!high' },
]

type S = {
  editor: boolean
  draft: string
  typing: boolean
  added: boolean
  done: boolean
  gone: boolean
}

const initial: S = { editor: false, draft: '', typing: false, added: false, done: false, gone: false }
const poster: S = { ...initial, editor: true, draft: DRAFT }

const REST = { wide: { x: 960, y: 262 }, compact: { x: 250, y: 118 } }

async function script(a: Act<S>) {
  await a.wait(800)
  await a.move({ at: 'new', x: 0.9, y: 0.72 })
  await a.wait(150)
  await a.click()
  await a.set({ editor: true })
  await a.wait(500)
  a.mark('type')
  a.put({ typing: true })
  await a.type('draft', DRAFT, { interval: 52 })
  a.put({ typing: false })
  await a.wait(900)
  a.mark('enter')
  await a.move({ at: 'create', x: 0.78, y: 0.7 })
  await a.wait(120)
  await a.click()
  // The dialog is gone before the list moves under it, so the two never overlap
  await a.set({ editor: false })
  await a.wait(140)
  await a.set({ added: true })
  await a.wait(1300)
  a.mark('check')
  await a.move({ at: 'bill', x: 0.72, y: 0.78 })
  await a.wait(200)
  await a.click()
  await a.set({ done: true })
  await a.wait(900)
  await a.set({ gone: true })
  await a.move('rest')
  await a.wait(2400)
}

function chipsFor(draft: string) {
  return CHIPS.map((c) => ({ ...c, on: new RegExp(`(^|\\s)${c.at.replace(/[!#]/g, '\\$&')}(\\s|$)`).test(draft) }))
}

type Playback = 'playing' | 'stopped' | 'done'

// The demo runs about 13 seconds, so it gets a way to stop it (WCAG 2.2.2).
// Stop swaps in the poster as a still; Replay remounts the stage, which is
// the story boundary, so the return to the opening frame has a visible cause.
export function HeroDemo() {
  const reduced = useReducedMotion()
  const [run, setRun] = useState(0)
  const [playback, setPlayback] = useState<Playback>('playing')
  const play = useCallback(async (a: Act<S>) => {
    await script(a)
    setPlayback('done')
  }, [])

  return (
    <div className="flex flex-col gap-2">
      <HeroStage key={`${run}-${playback === 'stopped'}`} script={playback === 'stopped' ? undefined : play} />
      {!reduced && (
        <div className="flex justify-end px-4 sm:px-8">
          {playback === 'playing' ? (
            <Button variant="ghost" size="sm" onClick={() => setPlayback('stopped')}>
              <Square data-icon="inline-start" />
              Stop the demo
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPlayback('playing')
                setRun((n) => n + 1)
              }}
            >
              <RotateCcw data-icon="inline-start" />
              Replay
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function HeroStage({ script: run }: { script?: (a: Act<S>) => Promise<void> }) {
  return (
    <Stage
      width={1152}
      height={520}
      compact={{ below: 720, width: 358, height: 356 }}
      initial={run ? initial : poster}
      poster={poster}
      script={run}
      play="once"
      cursor={{ at: REST }}
      className="look-todo oh"
    >
      {(s, _rect, layout) => {
        const wide = layout === 'wide'
        const today = (s.added ? 4 : 3) - (s.gone ? 1 : 0)
        return (
          <>
          <div className="oh-mask">
            <Window className="oh-win" sidebar={wide ? <Sidebar /> : undefined} sidebarWidth={216} title={undefined}>
              <div className="oh-main">
                <ScreenHead
                  title="Today"
                  sub="Monday, 9 November"
                  action={
                    <span className="oh-add" data-target="new" data-cursor="pointer">
                      <Plus className="o-icon" size={16} />
                      New task
                    </span>
                  }
                />
                <div className="oh-sections">
                  <Section label="Today" tone="var(--o-today)" count={<Count value={today} duration={500} />}>
                    <Collapse open={s.added}>
                      <TaskRow title="Call mom" time="7:00 PM" prio="high" meta={<><PrioFlag prio="high" /><TagPill name="family" hue="oklch(66% 0.17 350)" /></>} />
                    </Collapse>
                    <Collapse open={!s.gone}>
                      <TaskRow title="Pay the electricity bill" time="9:00 AM" prio="medium" done={s.done} target="bill" meta={<PrioFlag prio="medium" />} />
                    </Collapse>
                    <TaskRow title="Renew passport photos" time="10:30 AM" meta={<TagPill name="errands" hue="oklch(64% 0.11 215)" />} />
                    <TaskRow title="Water the plants" meta={<TagPill name="home" hue="oklch(64% 0.14 156)" />} />
                    <TaskRow title="Book a table for Friday" />
                    {/* The list carries on into the fade */}
                    {[128, 96].map((w) => (
                      <div key={w} className="oh-filler">
                        <span className="oh-filler__ring" />
                        <Bar w={w} h={7} r={3.5} tone={2} />
                      </div>
                    ))}
                  </Section>
                </div>
              </div>
            </Window>

            {/* The editor: Todo's New task dialog over a light scrim */}
            <div className="oh-scrim" data-on={s.editor || undefined} />
          </div>
            {/* Outside the mask, so the dialog stays whole over the window's fading foot */}
            <div className="oh-editor" data-on={s.editor || undefined} role="presentation">
              <div className="oh-editor__head">
                <span className="oh-editor__label">New task</span>
                <X className="o-icon" size={16} />
              </div>
              <div className="oh-editor__title" data-typing={s.typing || undefined}>
                {s.draft ? <span>{s.draft}</span> : <span className="oh-editor__placeholder">What needs doing?</span>}
                <span className="oh-caret" data-solid={s.typing || undefined} />
              </div>
              <span className="oh-editor__notes">Add notes…</span>
              <div className="oh-chips">
                {chipsFor(s.draft).map(({ key, icon: Icon, label, on }) => (
                  <span key={key} className="oh-chip" data-on={on || undefined}>
                    <Icon className="oh-chip__icon" size={12} />
                    {label}
                    <X className="oh-chip__x" size={12} />
                  </span>
                ))}
              </div>
              <div className="oh-editor__foot">
                <span className="oh-project">
                  <Inbox className="o-icon" size={14} />
                  Inbox
                </span>
                <span className="oh-create" data-target="create" data-cursor="pointer">
                  <Text>Create</Text>
                </span>
              </div>
            </div>
            <span data-target="rest" style={{ position: 'absolute', left: REST[layout].x, top: REST[layout].y }} />
          </>
        )
      }}
    </Stage>
  )
}
