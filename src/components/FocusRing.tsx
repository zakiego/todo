import { cloneElement, useState, type CSSProperties, type ReactElement } from 'react'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import type { TimerFace } from '@/lib/focus-prefs'
import type { FocusKind } from '@/lib/types'
import { cn } from '@/lib/utils'

const R = 88
const CIRCUMFERENCE = 2 * Math.PI * R
const TICKS = 60

export type FocusRingState = 'idle' | 'running' | 'paused' | 'done'

// The phase's colour: gold for focus (the in-progress marker's own hue), emerald
// for a break.
export const FOCUS_TONE: Record<FocusKind, string> = {
  focus: 'var(--in-progress)',
  break: 'var(--dot-later)',
  timer: 'var(--in-progress)',
}

// The timer's face, drawn the way the focus prefs say (`timerFace`, per device):
// - ring: a ring that fills as a countdown runs, with the time in the middle.
// - ticks: a dial of sixty ticks that light up as it runs. A stopwatch lights
//   the seconds of the current minute instead, since it has no end to fill toward.
// - bar: big digits over a bar that fills.
// - digits: just the time, big.
// Progress moves on the shared one-second clock, a step too small to see, and
// with no transition, which would repaint it every frame of the whole session.
// It's keyed by session and phase, so a new one starts empty. A stopwatch keeps
// the track and the light, and counts up. The light, the ring's halo and the paused
// pulse are CSS (app.css, "The Focus ring").
export function FocusRing({
  tone,
  state,
  progress,
  arcKey,
  digits,
  caption,
  children,
  className,
}: {
  tone: FocusKind
  state: FocusRingState
  /** Share of the countdown done, 0 to 1; null for a stopwatch. */
  progress: number | null
  /** Changes with the session and the phase. */
  arcKey: string
  digits: string
  caption: string
  /** Shown in the middle instead of the digits (the finished check, the Timer's fields). */
  children?: React.ReactNode
  className?: string
}) {
  const { timerFace: face } = useFocusPrefs()
  const share = progress === null ? null : Math.min(1, Math.max(0, progress))
  const root = {
    'data-state': state,
    'data-face': face,
    style: { '--focus-tone': FOCUS_TONE[tone] } as CSSProperties,
  }

  if (face === 'bar' || face === 'digits') {
    return (
      <div
        {...root}
        // As wide as the page allows, and no wider than a rotated phone is tall.
        className={cn(
          'focus-ring @container relative flex w-full max-w-[min(34rem,88vw,100dvh)] flex-col items-center py-4',
          className,
        )}
      >
        <div className="relative flex w-full flex-col items-center">
          {children || <Digits digits={digits} face={face} />}
          {face === 'bar' && <Bar share={share} arcKey={arcKey} />}
          {!children && <Caption caption={caption} className={face === 'bar' ? 'mt-3' : 'mt-1'} />}
        </div>
      </div>
    )
  }

  return (
    <div
      {...root}
      // 52dvh: on a rotated phone the ring leaves room for the controls. A size
      // container, so the digits below scale with whatever size it is.
      className={cn('focus-ring @container relative aspect-square w-[min(17rem,72vw,52dvh)] md:w-80', className)}
    >
      {/* Only the ring glows; the other faces sit on the page as they are. */}
      {face === 'ring' && <div className="focus-halo" aria-hidden />}
      {face === 'ticks' ? (
        <Ticks lit={litTicks(share, digits)} />
      ) : (
        <>
          <svg viewBox="0 0 200 200" className="absolute inset-0 size-full -rotate-90" aria-hidden>
            <circle cx="100" cy="100" r={R} fill="none" strokeWidth="8" stroke="var(--focus-track)" />
            {share !== null && (
              <circle
                key={arcKey}
                cx="100"
                cy="100"
                r={R}
                fill="none"
                strokeWidth="8"
                strokeLinecap="round"
                stroke="var(--focus-tone)"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={CIRCUMFERENCE * (1 - share)}
                // A round cap would still draw a dot at nothing done.
                opacity={share > 0 ? 1 : 0}
              />
            )}
          </svg>
          {/* The light is a turning square, and its corners reach past the ring as it
              turns: on a 320px screen, past the page. */}
          <div className="absolute inset-0 overflow-clip rounded-full" aria-hidden>
            <div className="focus-light" />
          </div>
        </>
      )}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {children || (
          <>
            <Digits digits={digits} face={face} />
            <Caption caption={caption} className="mt-2.5 max-w-[70%]" />
          </>
        )}
      </div>
    </div>
  )
}

function Digits({ digits, face }: { digits: string; face: TimerFace }) {
  const wide = face === 'bar' || face === 'digits'
  return (
    <span
      role="timer"
      className={cn(
        'focus-digits num font-semibold leading-none tracking-tight',
        // In shares of the ring, so the longest ("+12:34:56", a timer left
        // overnight) stays inside its band on a 320px screen too.
        !wide && (digits.length > 8 ? 'text-[13cqw]' : digits.length > 7 ? 'text-[15cqw]' : 'text-[19cqw]'),
      )}
      // Without a ring round them the digits take most of the width: a character
      // runs about 0.54em, so this fills about 82% of it whatever the length,
      // capped so the short ones don't tower.
      style={wide ? { fontSize: `${Math.min(face === 'bar' ? 25 : 31, 82 / (Math.max(digits.length, 5) * 0.54))}cqw` } : undefined}
    >
      {digits}
    </span>
  )
}

function Caption({ caption, className }: { caption: string; className?: string }) {
  return <span className={cn('truncate text-[13px] font-medium text-muted-foreground', className)}>{caption}</span>
}

// A countdown lights a tick per sixtieth done, the first one as soon as it
// starts. A stopwatch lights the seconds of the minute it's in, read off the
// digits' last two.
function litTicks(share: number | null, digits: string): number {
  if (share !== null) return Math.ceil(share * TICKS)
  const seconds = Number(digits.slice(-2))
  return Number.isInteger(seconds) ? Math.min(seconds, TICKS) : 0
}

// Every fifth tick is longer, like a watch's hour marks. The newest lit one
// pulses while it runs.
function Ticks({ lit }: { lit: number }) {
  return (
    <svg viewBox="0 0 200 200" className="absolute inset-0 size-full" aria-hidden>
      {Array.from({ length: TICKS }, (_, i) => {
        const major = i % 5 === 0
        const on = i < lit
        return (
          <line
            key={i}
            x1="100"
            x2="100"
            y1={major ? 6 : 9}
            y2="20"
            strokeWidth={major ? 3.5 : 2.5}
            strokeLinecap="round"
            stroke={on ? 'var(--focus-tone)' : 'var(--focus-track)'}
            transform={`rotate(${i * 6} 100 100)`}
            className="focus-tick"
            data-head={on && i === lit - 1 ? '' : undefined}
          />
        )
      })}
    </svg>
  )
}

// A stopwatch has no end to fill toward, so its light runs the whole track.
function Bar({ share, arcKey }: { share: number | null; arcKey: string }) {
  return (
    <div className="relative mt-5 h-1.5 w-[78%] overflow-hidden rounded-full bg-(--focus-track)" aria-hidden>
      <div
        key={arcKey}
        className={cn('absolute inset-y-0 left-0 overflow-hidden rounded-full', share !== null && 'bg-(--focus-tone)')}
        style={{ width: `${(share ?? 1) * 100}%` }}
      >
        <div className="focus-bar-light" />
      </div>
    </div>
  )
}

/**
 * The icon of a button whose action changes under it (Pause to Resume, Cancel
 * to Stop, Pause to the break): the new one grows in out of a light blur, so
 * it reads as the icon turning into the next rather than two swapping (app.css,
 * `.focus-swap`). The label swaps at once beside it. Never on first paint, so
 * opening the screen shows the buttons as they are. The icon stays the
 * button's own child (keyed, not wrapped), which Button's `has-[>svg]` padding
 * and the keyboard rule's `:focus-visible >` both need. The call sites keep one
 * Button in the same place across their branches, so this state carries over.
 */
export function SwapIcon({ name, children }: { name: string; children: ReactElement<{ className?: string }> }) {
  const [first] = useState(name)
  const [changed, setChanged] = useState(false)
  if (!changed && name !== first) setChanged(true)
  return cloneElement(children, { key: name, className: cn(children.props.className, changed && 'focus-swap') })
}

/** A small drawing of each face, for the settings. */
export function TimerFaceIcon({ face }: { face: TimerFace }) {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden>
      {face === 'ring' && (
        <>
          <circle cx="12" cy="12" r="9" strokeWidth="2" opacity="0.35" />
          <path d="M12 3a9 9 0 0 1 9 9" strokeWidth="2" />
        </>
      )}
      {face === 'ticks' &&
        Array.from({ length: 12 }, (_, i) => (
          <line
            key={i}
            x1="12"
            x2="12"
            y1="2.5"
            y2="5.5"
            strokeWidth="1.75"
            opacity={i < 4 ? 1 : 0.35}
            transform={`rotate(${i * 30} 12 12)`}
          />
        ))}
      {face === 'bar' && (
        <>
          <text x="12" y="13" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor" stroke="none">
            12
          </text>
          <line x1="4" x2="20" y1="19" y2="19" strokeWidth="2" opacity="0.35" />
          <line x1="4" x2="11" y1="19" y2="19" strokeWidth="2" />
        </>
      )}
      {face === 'digits' && (
        <text x="12" y="17" textAnchor="middle" fontSize="14" fontWeight="700" fill="currentColor" stroke="none">
          12
        </text>
      )}
    </svg>
  )
}
