import { useCallback, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, ChevronUp, History, Pause, Play, Plus, RotateCcw, X } from 'lucide-react'
import { toast } from 'sonner'
import { SheetChips } from '@/components/BottomSheet'
import { FocusRing, SwapIcon } from '@/components/FocusRing'
import { FocusScratchpad } from '@/components/FocusScratchpad'
import { SoundToggle, TimerSettings } from '@/components/FocusSettings'
import { JustTheTime, JustTheTimeButton } from '@/components/JustTheTime'
import { ScreenHeader } from '@/components/ScreenHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useTimer } from '@/hooks/useTimer'
import { useWakeLock } from '@/hooks/useWakeLock'
import { useNow } from '@/lib/clock'
import { breakOverClock, formatClock } from '@/lib/focus'
import { setFocusPrefs } from '@/lib/focus-prefs'
import {
  MAX_TIMER_LABEL,
  TIMER_EXTENSION_SECONDS,
  timerLeftAt,
  timerProgressAt,
  type TimerState,
} from '@/lib/timer'
import {
  clearCountdown,
  commandCountdown,
  extendFinishedCountdown,
  putAwayCountdown,
  restoreCountdown,
  startCountdown,
} from '@/lib/timer-actions'
import { cn } from '@/lib/utils'

const PRESET_MINUTES = [1, 3, 5, 10, 15, 30]
const pill = 'h-12 rounded-full px-6 text-base'

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const twoDigits = (n: number) => String(n).padStart(2, '0')

// A plain countdown for anything that isn't a focus session: set a time, start
// it, and it rings at zero. It runs beside a focus session and stays out of the
// stats. Like Focus, the screen keeps to the ring and a button or two, with no
// sidebar on desktop. The scratchpad is the same one Focus has, and with no
// session live it goes the same way: Done or Again saves it with the run and
// empties it, and a start brings the Todo pad over (timer-actions.ts). Every
// finished run is kept for the Timer's own history (/timer/history).
export function Timer() {
  const timer = useTimer()
  const prefs = useFocusPrefs()
  const running = timer?.status === 'running'
  // One that's gone off counts on from zero, so it ticks as well.
  const now = useNow(running || timer?.status === 'done')
  const stretch = !timer ? null : timer.status === 'done' ? 'over' : 'counting'
  const [bare, setBare] = useState<typeof stretch>(null)
  // Going off brings the page back, with its Done and Again. Opened after that,
  // it stays and shows the time counting on.
  if (bare && bare !== stretch) setBare(null)
  const leave = useCallback(() => setBare(null), [])
  useWakeLock((running && prefs.keepScreenOn) || (bare !== null && timer?.status !== 'paused'))
  return (
    <div>
      <ScreenHeader
        title="Timer"
        action={
          <div className="flex items-center gap-1.5">
            {/* First, so it appears where the row grows from (it's right-aligned)
                and the buttons a hand already knows stay where they were. */}
            {stretch && <JustTheTimeButton onClick={() => setBare(stretch)} />}
            <SoundToggle />
            <FocusScratchpad />
            <Button
              variant="outline"
              size="icon"
              render={<Link to="/timer/history" />}
              aria-label="History"
              title="History"
              className="relative after:absolute after:-inset-1"
            >
              <History className="size-4" />
            </Button>
            <TimerSettings />
          </div>
        }
      />
      {timer ? <TimerCountdown timer={timer} now={now} /> : <TimerSetup seconds={prefs.timerSeconds} />}
      {bare && timer && (
        <JustTheTime time={timerDigits(timer, now)} paused={timer.status === 'paused'} onLeave={leave} />
      )}
    </div>
  )
}

function timerDigits(t: TimerState, now: number): string {
  return t.status === 'done' ? breakOverClock({ endedAt: t.doneAt }, now) : formatClock(timerLeftAt(t, now))
}

// Setting it up: the ring holds the time, a preset sets it in one tap, and the
// length is kept for next time. The full-screen Notebook docks it too.
export function TimerSetup({ seconds, presets = PRESET_MINUTES }: { seconds: number; presets?: number[] }) {
  const [label, setLabel] = useState('')
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  const set = (h: number, m: number, s: number) => setFocusPrefs({ timerSeconds: h * 3600 + m * 60 + s })
  return (
    <section className="flex flex-col items-center gap-7 pt-2 md:pt-6">
      <Input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        maxLength={MAX_TIMER_LABEL}
        placeholder="What's it for?"
        aria-label="What it's for"
        className="h-10 max-w-64 rounded-full text-center"
      />
      <FocusRing tone="focus" state="idle" progress={0} arcKey="idle" digits="" caption="">
        <div className="flex items-center">
          <TimeField label="hr" name="Hours" value={hours} max={23} onChange={(h) => set(h, minutes, secs)} />
          <TimeField label="min" name="Minutes" value={minutes} max={59} onChange={(m) => set(hours, m, secs)} />
          <TimeField label="sec" name="Seconds" value={secs} max={59} onChange={(s) => set(hours, minutes, s)} />
        </div>
      </FocusRing>
      <div className="w-fit max-w-full">
        <SheetChips
          value={String(seconds)}
          choices={presets.map((m) => ({ value: String(m * 60), label: `${m} min` }))}
          onSelect={(value) => setFocusPrefs({ timerSeconds: Number(value) })}
        />
      </div>
      <Button
        size="lg"
        className="h-12 min-w-44 rounded-full text-base"
        disabled={seconds === 0}
        onClick={() => startCountdown(seconds, label)}
      >
        <Play className="size-4 fill-current" />
        Start timer
      </Button>
    </section>
  )
}

// One part of the time: arrows to walk it, wrapping round at the ends, or tap
// the digits to type them. It shows what's being typed until it loses focus,
// then the tidy two digits.
function TimeField({
  label,
  name,
  value,
  max,
  onChange,
}: {
  label: string
  name: string
  value: number
  max: number
  onChange: (n: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const arrow =
    'relative flex size-8 items-center justify-center rounded-full text-muted-foreground transition-[scale] duration-150 ease-out-quint active:scale-[0.97] active:bg-accent hover:text-foreground after:absolute after:-inset-1 [&_svg]:size-4'
  return (
    <div className="flex w-[4.25rem] flex-col items-center gap-0.5 md:w-20">
      <button
        type="button"
        className={arrow}
        aria-label={`More ${name.toLowerCase()}`}
        onClick={() => onChange(value >= max ? 0 : value + 1)}
      >
        <ChevronUp />
      </button>
      <input
        inputMode="numeric"
        aria-label={name}
        value={draft ?? twoDigits(value)}
        onFocus={(e) => {
          setDraft(twoDigits(value))
          e.target.select()
        }}
        onBlur={() => setDraft(null)}
        onChange={(e) => {
          // A third digit pushes the oldest out, the way a microwave's keypad does.
          const digits = e.target.value.replace(/\D/g, '').slice(-2)
          setDraft(digits)
          onChange(Math.min(Number(digits), max))
        }}
        className="num w-full rounded-lg bg-transparent text-center text-[2.5rem] font-semibold leading-tight tracking-tight outline-none focus-visible:bg-accent md:text-5xl"
      />
      <button
        type="button"
        className={arrow}
        aria-label={`Less ${name.toLowerCase()}`}
        onClick={() => onChange(value <= 0 ? max : value - 1)}
      >
        <ChevronDown />
      </button>
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
    </div>
  )
}

// Running, paused or gone off. Done finishes it, early or not, and takes the
// scratchpad to History the way a focus session's Stop does. Cancel drops it
// with no record and leaves the pad, with an Undo rather than asking first. One
// that's gone off counts on from zero, so coming back to it says how long ago.
export function TimerCountdown({ timer, now }: { timer: TimerState; now: number }) {
  const { timerSeconds } = useFocusPrefs()
  const done = timer.status === 'done'
  const paused = timer.status === 'paused'
  const extra = TIMER_EXTENSION_SECONDS / 60

  function cancel() {
    const was = clearCountdown()
    if (!was) return
    toast('Timer cancelled', { action: { label: 'Undo', onClick: () => restoreCountdown(was) } })
  }

  return (
    <section className="flex flex-col items-center gap-7 pt-2 md:pt-6">
      <p className="flex h-10 max-w-full items-center truncate text-sm font-medium text-muted-foreground">
        {untilLine(timer)}
      </p>
      <FocusRing
        tone="focus"
        state={timer.status}
        progress={timerProgressAt(timer, now)}
        arcKey={timer.id}
        digits={timerDigits(timer, now)}
        caption={done ? "Time's up" : paused ? 'Paused' : 'Timer'}
      />
      {/* The same two Buttons in either branch, so the second's icon turns into
          the next (SwapIcon). */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {done ? (
          <>
            {/* Done keeps its check, so it doesn't jump wider as the timer goes off. */}
            <Button variant="outline" size="lg" className={pill} onClick={putAwayCountdown}>
              <Check className="size-4" />
              Done
            </Button>
            <Button
              size="lg"
              className={cn(pill, 'min-w-36')}
              onClick={() => startCountdown(timerSeconds || timer.seconds, timer.label)}
            >
              <SwapIcon name="again">
                <RotateCcw className="size-4" />
              </SwapIcon>
              Again
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="lg" className={pill} onClick={putAwayCountdown}>
              <Check className="size-4" />
              Done
            </Button>
            <Button
              size="lg"
              className={cn(pill, 'min-w-36')}
              onClick={() => commandCountdown(paused ? 'resume' : 'pause')}
            >
              <SwapIcon name={paused ? 'resume' : 'pause'}>
                {paused ? <Play className="size-4 fill-current" /> : <Pause className="size-4 fill-current" />}
              </SwapIcon>
              {paused ? 'Resume' : 'Pause'}
            </Button>
          </>
        )}
      </div>
      <div className="flex items-center justify-center gap-2">
        {!done && (
          <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={cancel}>
            <X className="size-4" />
            Cancel
          </Button>
        )}
        <Button
          variant="ghost"
          className="gap-2 text-muted-foreground"
          aria-label={`Add ${extra} minute`}
          onClick={() => (done ? extendFinishedCountdown(TIMER_EXTENSION_SECONDS, timer.label) : commandCountdown('add'))}
        >
          <Plus className="size-4" />
          {extra} min
        </Button>
      </div>
    </section>
  )
}

function untilLine(t: TimerState): string {
  if (t.status !== 'running') return t.label
  const until = `until ${clockTime(t.endsAt)}`
  return t.label ? `${t.label} ${until}` : until[0].toUpperCase() + until.slice(1)
}
