import { useCallback, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Check,
  CircleCheck,
  Coffee,
  History,
  NotebookPen,
  Pause,
  Play,
  Plus,
  SkipForward,
  Square,
  X,
} from 'lucide-react'
import { FocusRing, SwapIcon, type FocusRingState } from '@/components/FocusRing'
import { FocusScratchpad } from '@/components/FocusScratchpad'
import { FocusSettings, SoundToggle } from '@/components/FocusSettings'
import { FocusTaskChip, FocusTaskPicker } from '@/components/FocusTaskPicker'
import { JustTheTime, JustTheTimeButton } from '@/components/JustTheTime'
import { ScreenHeader } from '@/components/ScreenHeader'
import { TaskCheckbox } from '@/components/TaskCheckbox'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useFocusSessions, useTasks } from '@/hooks/queries'
import { useFocusActions } from '@/hooks/useFocusActions'
import { useFocusNotes } from '@/hooks/useFocusNotes'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useWakeLock } from '@/hooks/useWakeLock'
import { unlockAudio } from '@/lib/chime'
import { FOCUS_NOTES_MAX } from '@/lib/constants'
import { useNow } from '@/lib/clock'
import {
  BREAK_EXTENSION_SECONDS,
  breakOverClock,
  endsAt,
  focusName,
  focusTitles,
  focusedSecondsAt,
  formatClock,
  formatDuration,
  inOvertime,
  isLive,
  liveClock,
  nextPhase,
  pomodorosToday,
} from '@/lib/focus'
import type { FocusMode, FocusSession, Task } from '@/lib/types'
import { cn } from '@/lib/utils'

/** Under this much focus a session can still be cancelled, leaving no record. */
const CANCEL_WINDOW_S = 60
/** How long a finished session keeps its card when nobody acts on it. */
const FINISHED_CARD_MS = 30 * 60_000
/** The last finished session whose card was dismissed on this device. */
const SEEN_KEY = 'todo:focus-seen'

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

// What the next session is for, picked before it starts: tasks, or words.
interface NextUp {
  taskIds: string[]
  label: string
}

// The Focus timer: a Pomodoro countdown or a stopwatch, on one task or several,
// or on a few words of your own. One session is live at a time, on every
// device: this screen shows it wherever it was started, and starting another
// ends it.
//
// It keeps to what a session needs: the tasks, the ring and one or two buttons.
// Countdown or stopwatch, the lengths and the sounds live in the settings, past
// sessions on the History screen, a note for stray thoughts behind the scratchpad
// button, and while a session runs, "just the time" takes the whole screen for
// nothing but the digits.
export function Focus() {
  const { sessions, isReady } = useFocusSessions()
  const prefs = useFocusPrefs()
  const live = sessions.find(isLive) ?? null
  const { finished, dismiss } = useFinished(sessions, live)
  // A break that's over keeps counting on its card, so the clock ticks for it too.
  const now = useNow(live?.status === 'running' || finished?.kind === 'break')
  const [bare, setBare] = useState(false)
  // The session ending brings the page back, with its card.
  if (bare && !live) setBare(false)
  const leave = useCallback(() => setBare(false), [])
  useWakeLock(live?.status === 'running' && (prefs.keepScreenOn || bare))

  return (
    <div>
      <ScreenHeader
        title="Focus"
        action={
          <div className="flex items-center gap-1.5">
            {/* First, so it appears where the row grows from (it's right-aligned)
                and the buttons a hand already knows stay where they were. */}
            {live && <JustTheTimeButton onClick={() => setBare(true)} />}
            <SoundToggle />
            <FocusScratchpad />
            <Button
              variant="outline"
              size="icon"
              render={<Link to="/focus/history" />}
              aria-label="History"
              title="History"
              className="relative after:absolute after:-inset-1"
            >
              <History className="size-4" />
            </Button>
            <FocusSettings />
          </div>
        }
      />
      <FocusTimer
        live={live}
        finished={finished}
        onDismiss={dismiss}
        lastFocus={sessions.find((s) => s.kind === 'focus')}
        now={now}
        pomodoros={pomodorosToday(sessions, Date.now())}
        ready={isReady}
      />
      {bare && live && (
        <JustTheTime
          time={liveClock(live, now)}
          paused={live.status === 'paused'}
          className={live.kind === 'break' ? 'text-dot-later' : undefined}
          onLeave={leave}
        />
      )}
    </div>
  )
}

// The countdown that just finished, until you act on it: its card offers what
// comes next. That's a focus session stopped at or past its end, or a break
// that ran out. One the cron closed while the app was away gets the card too,
// only without the chime (that's the runner's, for an end it saw).
function useFinished(sessions: FocusSession[], live: FocusSession | null) {
  const [seen, setSeen] = useState(readSeen)
  const last = sessions.find((s) => s.kind !== 'timer')
  const finished =
    !live &&
    last?.mode === 'timer' &&
    last.status === 'completed' &&
    last.endedAt !== null &&
    Date.now() - last.endedAt < FINISHED_CARD_MS &&
    last.id !== seen
      ? last
      : null
  const dismiss = (id: string) => {
    setSeen(id)
    try {
      window.localStorage.setItem(SEEN_KEY, id)
    } catch {
      // Storage blocked: it's dismissed for this visit only.
    }
  }
  return { finished, dismiss }
}

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

function FocusTimer({
  live,
  finished,
  onDismiss,
  lastFocus,
  now,
  pomodoros,
  ready,
}: {
  live: FocusSession | null
  finished: FocusSession | null
  onDismiss: (id: string) => void
  lastFocus: FocusSession | undefined
  now: number
  pomodoros: number
  ready: boolean
}) {
  const prefs = useFocusPrefs()
  const actions = useFocusActions()
  const { tasks } = useTasks()
  const taskOf = (id: string) => tasks.find((t) => t.id === id)
  const titleOf = (id: string) => taskOf(id)?.title
  // Picks up where the last focus session left off, with its tasks that are
  // still open.
  const [next, setNext] = useState<NextUp>(() =>
    lastFocus ? { taskIds: lastFocus.tasks.map((t) => t.id), label: lastFocus.label } : { taskIds: [], label: '' },
  )
  const upNext: NextUp = { taskIds: next.taskIds.filter((id) => taskOf(id)?.completed === false), label: next.label }

  const ring = finished
    ? finishedRing(finished, now)
    : live
      ? liveRing(live, now)
      : idleRing(prefs.mode, prefs.focusMinutes)
  const shown = finished ?? live
  // A focus session in overtime has earned its pomodoro, though it only counts
  // once it ends: the break it's offered is the one that comes after it.
  const earned = live && inOvertime(live, now) ? pomodoros + 1 : pomodoros
  const breakLabel = nextPhase('focus', earned, prefs).label

  // Every start is a tap, which is also when iOS lets the chime play later.
  function startFocus() {
    unlockAudio()
    actions.start({
      kind: 'focus',
      mode: prefs.mode,
      plannedSeconds: prefs.mode === 'timer' ? prefs.focusMinutes * 60 : null,
      taskIds: upNext.taskIds,
      label: upNext.label,
    })
  }

  // Ends a focus session still running, with all its time, as it starts.
  function startBreak() {
    unlockAudio()
    actions.startBreak(prefs, earned)
  }

  // Picking tasks picks them for the next session too, so the one after a
  // break carries on with them.
  function pick(taskIds: string[], label: string) {
    setNext({ taskIds, label })
    if (live?.kind === 'focus') actions.setTasks(live, taskIds, label)
  }

  // What the chip shows: the live session's tasks, or the next one's.
  const current: Pick<FocusSession, 'tasks' | 'label'> =
    live?.kind === 'focus'
      ? live
      : { tasks: upNext.taskIds.map((id) => ({ id, title: titleOf(id) ?? '' })), label: upNext.label }

  return (
    <section className="flex flex-col items-center gap-7 pt-2 md:pt-6">
      {live?.kind === 'break' ? (
        <p className="flex h-10 items-center gap-2 text-sm font-medium text-muted-foreground">
          <Coffee className="size-4" />
          {endsAt(live) === null ? live.label : `${live.label} until ${clockTime(endsAt(live)!)}`}
        </p>
      ) : (
        <FocusTaskPicker taskIds={current.tasks.map((t) => t.id)} label={current.label} onPick={pick}>
          <FocusTaskChip
            titles={focusTitles(current, titleOf)}
            onTasks={current.tasks.length > 0}
            placeholder="What are you working on?"
          />
        </FocusTaskPicker>
      )}

      <FocusRing
        tone={shown?.kind ?? 'focus'}
        state={ring.state}
        progress={ring.progress}
        // The same key from live to finished, so the arc closes rather than
        // redrawing.
        arcKey={shown ? `${shown.id}:${shown.kind}` : 'idle'}
        digits={ring.digits}
        caption={ring.caption}
      >
        {finished?.kind === 'focus' && <FinishedMark />}
      </FocusRing>

      {finished ? (
        <FinishedCard
          session={finished}
          name={focusName(finished, titleOf)}
          tasks={finished.tasks.flatMap((t) => taskOf(t.id) ?? []).filter((t) => t.status !== 'cancelled')}
          breakLabel={breakLabel}
          onSkip={() => onDismiss(finished.id)}
          onBreak={startBreak}
          onFocus={startFocus}
        />
      ) : live ? (
        <LiveControls live={live} now={now} breakLabel={breakLabel} onBreak={startBreak} />
      ) : (
        <Button size="lg" className="h-12 min-w-44 rounded-full text-base" disabled={!ready} onClick={startFocus}>
          <Play className="size-4 fill-current" />
          Start focus
        </Button>
      )}
    </section>
  )
}

interface RingView {
  state: FocusRingState
  progress: number | null
  digits: string
  caption: string
}

// Past its end a focus countdown keeps its full ring and counts up from it:
// "+04:12", overtime.
function liveRing(live: FocusSession, now: number): RingView {
  const paused = live.status === 'paused'
  const caption = paused
    ? 'Paused'
    : live.kind === 'break'
      ? live.label
      : inOvertime(live, now)
        ? 'Overtime'
        : live.mode === 'stopwatch'
          ? 'Stopwatch'
          : 'Focus'
  return {
    state: paused ? 'paused' : 'running',
    progress: live.plannedSeconds === null ? null : focusedSecondsAt(live, now) / live.plannedSeconds,
    digits: liveClock(live, now),
    caption,
  }
}

function idleRing(mode: FocusMode, focusMinutes: number): RingView {
  return {
    state: 'idle',
    progress: mode === 'timer' ? 0 : null,
    digits: formatClock(mode === 'timer' ? focusMinutes * 60 : 0),
    caption: mode === 'timer' ? 'Ready' : 'Stopwatch',
  }
}

// The countdown ran out: the ring closes. Focus gets a check popping in its
// middle. A break counts on from its end instead, the way a focus session
// shows its overtime, so coming back from it says how long it ran over.
function finishedRing(s: FocusSession, now: number): RingView {
  return s.kind === 'break'
    ? { state: 'done', progress: 1, digits: breakOverClock(s, now), caption: "Break's over" }
    : { state: 'done', progress: 1, digits: '', caption: '' }
}

function FinishedMark() {
  return (
    <>
      <span className="focus-check flex size-16 items-center justify-center rounded-full bg-(--focus-tone) text-background">
        <Check className="size-8 stroke-[3]" />
      </span>
      <span className="mt-3 text-[15px] font-semibold">Focus done</span>
    </>
  )
}

// What comes after a finished session: the break it earned (or, after a break,
// the next focus), or Skip to set up something else. A focus session on a
// task that's still open can close the task from here too, and one on several
// lists them to tick off the ones that got done.
function FinishedCard({
  session,
  name,
  tasks,
  breakLabel,
  onSkip,
  onBreak,
  onFocus,
}: {
  session: FocusSession
  /** What it was for, in words. */
  name: string
  /** The tasks it was on that are still around. */
  tasks: Task[]
  breakLabel: string
  onSkip: () => void
  onBreak: () => void
  onFocus: () => void
}) {
  const taskActions = useTaskActions()
  const pill = 'h-12 rounded-full px-6 text-base'
  const focus = session.kind === 'focus'
  const [task] = tasks
  return (
    <div className="flex flex-col items-center gap-4">
      <p className="line-clamp-2 max-w-80 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {focus
          ? `${formatDuration(session.focusedSeconds)} ${name ? `on ${name}` : 'of focus'}`
          : 'Ready for the next one?'}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button variant="outline" size="lg" className={pill} onClick={onSkip}>
          Skip
        </Button>
        <Button size="lg" className={cn(pill, 'min-w-44')} onClick={focus ? onBreak : onFocus}>
          {focus ? <Coffee className="size-4" /> : <Play className="size-4 fill-current" />}
          {focus ? `Start ${breakLabel.toLowerCase()}` : 'Start focus'}
        </Button>
      </div>
      {focus && (
        <div className="flex w-full flex-col items-center gap-1">
          <FinishedNote session={session} />
          {tasks.length > 1 ? (
            <ul aria-label="Mark tasks done" className="flex w-full max-w-xs flex-col">
              {tasks.map((t) => (
                <li key={t.id} className="flex min-h-10 items-center gap-3 px-1">
                  <TaskCheckbox
                    checked={t.completed}
                    inProgress={t.status === 'in_progress'}
                    label={t.title}
                    className="size-[18px] after:size-9"
                    dotClassName="size-[45%]"
                    onCheckedChange={(done) => taskActions.toggle(t, done)}
                  />
                  <span className={cn('min-w-0 flex-1 truncate text-sm', t.completed && 'text-muted-foreground line-through')}>
                    {t.title}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            task &&
            !task.completed && (
              <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={() => taskActions.toggle(task, true)}>
                <CircleCheck className="size-4" />
                Mark the task done
              </Button>
            )
          )}
        </div>
      )}
    </div>
  )
}

// A line on what got done, while it's fresh. Folded into a button until it's
// wanted, unless the session already has notes (the scratchpad it took in),
// which show as they are; the notes save as you type (useFocusNotes).
function FinishedNote({ session }: { session: FocusSession }) {
  const notes = useFocusNotes(session)
  // The caret, and a phone's keyboard, only come with a tap on "Add a note".
  const [open, setOpen] = useState<'shown' | 'typing' | null>(null)
  if (!open && notes.text) setOpen('shown')
  if (!open) {
    return (
      <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={() => setOpen('typing')}>
        <NotebookPen className="size-4" />
        Add a note
      </Button>
    )
  }
  return (
    <Textarea
      autoFocus={open === 'typing'}
      value={notes.text}
      onChange={(e) => notes.setText(e.target.value)}
      onBlur={notes.save}
      placeholder="What got done, what's next"
      aria-label="Notes"
      dir="auto"
      maxLength={FOCUS_NOTES_MAX}
      className="mb-2 max-h-48 min-h-20 w-full max-w-sm"
    />
  )
}

// Pause or Resume, and the way out: Cancel for the first minute (no record of
// a start that didn't take, with an Undo), Stop after that (the time counts).
// Once a focus countdown runs into overtime, the break it earned takes Pause's
// place: the session only ends when you stop it or take the break. A break
// has Skip, and +5 min for when it's too short.
function LiveControls({
  live,
  now,
  breakLabel,
  onBreak,
}: {
  live: FocusSession
  now: number
  breakLabel: string
  onBreak: () => void
}) {
  const actions = useFocusActions()
  const pill = 'h-12 rounded-full px-6 text-base'
  if (live.kind === 'break') {
    const extra = BREAK_EXTENSION_SECONDS / 60
    return (
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button variant="outline" size="lg" className={pill} onClick={() => actions.stop(live)}>
          <SkipForward className="size-4" />
          Skip break
        </Button>
        <Button
          variant="outline"
          size="lg"
          className={pill}
          aria-label={`Add ${extra} minutes`}
          onClick={() => {
            // Its new end still chimes, and a tap is when iOS allows that.
            unlockAudio()
            actions.extend(live)
          }}
        >
          <Plus className="size-4" />
          {extra} min
        </Button>
      </div>
    )
  }
  const paused = live.status === 'paused'
  // The shared clock stood still through a pause, so on the render a Resume
  // makes, `now` is from before it: the session would read as just started (or
  // short of its end) for a frame, and the icons would swap there and back.
  const at = Math.max(now, Date.now())
  const early = focusedSecondsAt(live, at) < CANCEL_WINDOW_S
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <Button
        variant="outline"
        size="lg"
        className={pill}
        onClick={() => (early ? actions.cancel(live) : actions.stop(live))}
      >
        <SwapIcon name={early ? 'cancel' : 'stop'}>
          {early ? <X className="size-4" /> : <Square className="size-3.5 fill-current" />}
        </SwapIcon>
        {early ? 'Cancel' : 'Stop'}
      </Button>
      {/* One Button in this place either way, so its icon turns into the next. */}
      {!paused && inOvertime(live, at) ? (
        <Button size="lg" className={cn(pill, 'min-w-36')} onClick={onBreak}>
          <SwapIcon name="break">
            <Coffee className="size-4" />
          </SwapIcon>
          Start {breakLabel.toLowerCase()}
        </Button>
      ) : (
        <Button
          size="lg"
          className={cn(pill, 'min-w-36')}
          onClick={() => {
            if (!paused) return actions.pause(live)
            unlockAudio()
            actions.resume(live)
          }}
        >
          <SwapIcon name={paused ? 'resume' : 'pause'}>
            {paused ? <Play className="size-4 fill-current" /> : <Pause className="size-4 fill-current" />}
          </SwapIcon>
          {paused ? 'Resume' : 'Pause'}
        </Button>
      )}
    </div>
  )
}
