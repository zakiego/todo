import { Check, NotebookPen, Pause, Square, X } from 'lucide-react'
import { Stage } from '../stageshow/stage'
import { Bar, Text, Window } from '../stageshow/window'
import './look-todo.css'
import './parts.css'
import './focus.css'

// Todo's Focus screen as a still: a session on a task, the ring two thirds
// through, and the scratchpad docked beside it with what came up so far (a
// ticked item, one in progress, one open). The window is pinned top-left in
// its tile and runs off the right and bottom; the pad's later lines are what
// the crop takes.
//
// Real strings: the task, the time, the caption, the pad's four lines.

const R = 88
const C = 2 * Math.PI * R

type Line = { state: 'done' | 'doing' | 'open' | 'bullet'; text: string }
const PAD: Line[] = [
  { state: 'done', text: 'Outline the hero section' },
  { state: 'doing', text: 'Pick the story for the demo' },
  { state: 'open', text: 'Ask for feedback on the copy' },
  { state: 'bullet', text: 'Chips match the parser labels' },
]

function PadLine({ state, text }: Line) {
  return (
    <div className="of-line" data-state={state}>
      {state === 'bullet' ? (
        <span className="of-bullet" />
      ) : (
        <span className="of-box" data-state={state}>
          {state === 'done' && <Check size={10} strokeWidth={3.5} />}
          {state === 'doing' && <span className="of-box__dot" />}
        </span>
      )}
      <Text className="of-line__text">{text}</Text>
    </div>
  )
}

export function FocusDemo() {
  return (
    <Stage width={560} height={420} compact={{ below: 440, width: 358, height: 330 }} className="look-todo of">
      {(_s, _rect, layout) => (
        <Window className="of-win" title="Focus">
          <div className="of-body">
            <div className="of-timer">
              <div className="of-task">
                <span className="of-task__dot" />
                <Text className="of-task__name">Write the landing page copy</Text>
              </div>
              <div className="of-ring">
                <svg viewBox="0 0 200 200" aria-hidden>
                  <circle cx="100" cy="100" r={R} className="of-ring__track" />
                  <circle cx="100" cy="100" r={R} className="of-ring__arc" strokeDasharray={C} strokeDashoffset={C * (1 - 0.66)} />
                </svg>
                <div className="of-ring__center">
                  <span className="of-digits">08:24</span>
                  <span className="of-caption">Focus</span>
                </div>
              </div>
              {/* On a phone the ring is the subject; the controls are what the crop takes */}
              {layout === 'wide' && (
                <div className="of-actions">
                  <span className="of-btn">
                    <Pause size={16} />
                    Pause
                  </span>
                  <span className="of-btn of-btn--quiet">
                    <Square size={14} />
                    Stop
                  </span>
                </div>
              )}
            </div>
            {layout === 'wide' && (
              <div className="of-pad">
                <div className="of-pad__head">
                  <div className="of-tabs">
                    <span className="of-tab" data-on>
                      <NotebookPen size={14} />
                      Scratchpad
                    </span>
                    <span className="of-tab">Todo</span>
                  </div>
                  <X className="o-icon" size={16} />
                </div>
                <div className="of-lines">
                  {PAD.map((l) => (
                    <PadLine key={l.text} {...l} />
                  ))}
                  {/* The pad carries on past the crop */}
                  {[132, 104, 150, 118].map((w) => (
                    <div key={w} className="of-line">
                      <span className="of-bullet" />
                      <Bar w={w} h={7} r={3.5} tone={2} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Window>
      )}
    </Stage>
  )
}
