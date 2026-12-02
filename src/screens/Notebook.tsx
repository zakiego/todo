import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Hourglass,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  NotebookPen,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { ActionMenu, PressMenu } from '@/components/ActionMenu'
import { askAssistant } from '@/components/ChatDock'
import { EmptyState } from '@/components/EmptyState'
import { FOCUS_TONE } from '@/components/FocusRing'
import { MarkdownEditor } from '@/components/MarkdownEditor'
import { ScreenHeader } from '@/components/ScreenHeader'
import { Button } from '@/components/ui/button'
import { createNotebook, deleteNotebookMutation, renameNotebookMutation, runMutation, useNotebooks } from '@/hooks/queries'
import { useChat } from '@/hooks/useChat'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useNotebookPage } from '@/hooks/useNotebookPage'
import { useTimer } from '@/hooks/useTimer'
import { useWakeLock } from '@/hooks/useWakeLock'
import { TimerCountdown, TimerSetup } from '@/screens/Timer'
import { useNow } from '@/lib/clock'
import { setChatOpen } from '@/lib/chat-store'
import { breakOverClock, formatClock } from '@/lib/focus'
import { setFocusPrefs } from '@/lib/focus-prefs'
import { NOTEBOOK_PAGE_MAX, NOTEBOOK_TITLE_MAX } from '@/lib/constants'
import {
  editedLabel,
  getHiddenNotebooks,
  hideNotebook,
  notebookName,
  subscribeHiddenNotebooks,
  UNTITLED,
  unhideNotebook,
} from '@/lib/notebook'
import { timerLeftAt, type TimerState } from '@/lib/timer'
import { commandCountdown, putAwayCountdown, startCountdown } from '@/lib/timer-actions'
import { cn, formatCount } from '@/lib/utils'

/** The docked Timer's lengths, in minutes: a short sprint or a pomodoro. */
const DOCK_PRESETS = [5, 25]

type ViewProps = { id: string; title: string }

// The notebooks, the last written in first, each a title and a line of its page.
// A new one opens at once, ready to write in.
export function NotebookList() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data: notebooks, isPending, isError, refetch } = useNotebooks()
  const remove = useDeleteNotebook()
  const now = useNow(false)
  const open = () => void navigate({ to: '/notebook/$notebookId', params: { notebookId: createNotebook(qc) } })
  return (
    <div>
      <ScreenHeader
        subtitle={notebooks?.length ? `${formatCount(notebooks.length)} ${notebooks.length === 1 ? 'notebook' : 'notebooks'}` : undefined}
        title="Notebook"
        action={
          <Button variant="ghost" size="sm" onClick={open}>
            <Plus />
            New
          </Button>
        }
      />
      {notebooks?.length ? (
        <ul className="overflow-hidden rounded-2xl border border-border bg-card">
          {notebooks.map((n) => (
            <li key={n.id} className="border-b border-border last:border-b-0">
              <PressMenu
                title={notebookName(n.title)}
                heading={notebookName(n.title)}
                groups={[[{ label: 'Delete', icon: <Trash2 />, destructive: true, onSelect: () => remove(n.id, n.title) }]]}
              >
                <Link
                  to="/notebook/$notebookId"
                  params={{ notebookId: n.id }}
                  className="flex items-center gap-3 px-4 py-3 select-none hover:bg-accent/60 active:bg-accent [-webkit-touch-callout:none]"
                >
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className={cn('block truncate text-[15px] font-semibold', !n.title && 'text-muted-foreground')}>
                      {notebookName(n.title)}
                    </span>
                    <span dir="auto" className="block truncate text-[13px] text-muted-foreground">
                      {n.preview || 'Empty'}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[13px] text-muted-foreground">{editedLabel(n.updatedAt, now)}</span>
                </Link>
              </PressMenu>
            </li>
          ))}
        </ul>
      ) : isPending ? null : isError ? (
        <EmptyState
          icon={NotebookPen}
          title="Couldn't load your notebooks"
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={NotebookPen}
          title="No notebooks yet"
          description="Notes, plans, anything. Nothing written here becomes a task."
          action={
            <Button onClick={open}>
              <Plus />
              New notebook
            </Button>
          }
        />
      )}
    </div>
  )
}

/** Delete a notebook behind an Undo toast: it goes from the list at once, and from the server when the toast closes. */
function useDeleteNotebook() {
  const qc = useQueryClient()
  return useCallback(
    (id: string, title: string) => {
      hideNotebook(id)
      let settled = false
      const send = () => {
        if (settled) return
        settled = true
        void runMutation(qc, deleteNotebookMutation(qc, id), undefined)
          .then(() => unhideNotebook(id))
          .catch(() => unhideNotebook(id))
      }
      toast(`Deleted “${notebookName(title)}”`, {
        action: {
          label: 'Undo',
          onClick: () => {
            settled = true
            unhideNotebook(id)
          },
        },
        onDismiss: send,
        onAutoClose: send,
      })
    },
    [qc],
  )
}

// One notebook: its title, which you edit in place, over its page. The whole
// page is the input, and it's only notes: nothing on it is a task. Full screen
// takes the page over the whole window with the Timer beside it, for writing
// against the clock. On desktop the Timer can be put away there (per device),
// leaving just the page.
export function NotebookView({ id }: { id: string }) {
  const [full, setFull] = useState(false)
  const leave = useCallback(() => setFull(false), [])
  const qc = useQueryClient()
  const navigate = useNavigate()
  const remove = useDeleteNotebook()
  const { data: notebooks } = useNotebooks()
  const hidden = useSyncExternalStore(subscribeHiddenNotebooks, getHiddenNotebooks, getHiddenNotebooks)
  const notebook = notebooks?.find((n) => n.id === id)
  const title = notebook?.title ?? ''
  if (notebooks && !notebook && !hidden.has(id)) {
    return (
      <EmptyState
        icon={NotebookPen}
        title="This notebook isn't here"
        description="It may have been deleted on another device."
        action={
          <Button variant="outline" render={<Link to="/notebook" />}>
            All notebooks
          </Button>
        }
      />
    )
  }
  const del = () => {
    void navigate({ to: '/notebook' })
    remove(id, title)
  }
  const create = () => void navigate({ to: '/notebook/$notebookId', params: { notebookId: createNotebook(qc) } })
  return (
    <div>
      <ScreenHeader
        subtitle={<NotebookPosition id={id} />}
        title={notebookName(title)}
        titleField={<TitleField key={id} id={id} title={title} />}
        action={
          <div className="flex items-center gap-1">
            <NotebookNav id={id} />
            {/* Everything but turning pages goes in one menu, so the header stays three buttons. */}
            <ActionMenu
              title="Notebook"
              heading={notebookName(title)}
              groups={[
                [
                  { label: 'Full screen', icon: <Maximize2 />, onSelect: () => setFull(true), movesFocus: true },
                  { label: 'New notebook', icon: <Plus />, onSelect: create },
                ],
                [{ label: 'Delete notebook', icon: <Trash2 />, destructive: true, onSelect: del }],
              ]}
            >
              <Button variant="ghost" size="icon" aria-label="More">
                <MoreHorizontal />
              </Button>
            </ActionMenu>
          </div>
        }
      />
      {/* One page at a time: going full screen moves it, and leaving saves first. */}
      {full ? <FullScreen id={id} title={title} onLeave={leave} /> : <Page key={id} id={id} title={title} />}
    </div>
  )
}

// The notebooks in the order they were made, the way a day's pages ran: left
// goes to the one before, right to the one after.
function useNotebookSiblings(id: string) {
  const { data: notebooks } = useNotebooks()
  const ordered = useMemo(
    () => [...(notebooks ?? [])].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    [notebooks],
  )
  const at = ordered.findIndex((n) => n.id === id)
  return {
    at,
    count: ordered.length,
    prev: at > 0 ? ordered[at - 1] : undefined,
    next: at >= 0 && at < ordered.length - 1 ? ordered[at + 1] : undefined,
  }
}

/** Over the title: "Notebooks · 2 of 5", which opens the list. */
function NotebookPosition({ id }: { id: string }) {
  const { at, count } = useNotebookSiblings(id)
  return (
    <Link to="/notebook" className="rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
      Notebooks
      {at >= 0 && count > 1 && ` · ${formatCount(at + 1)} of ${formatCount(count)}`}
    </Link>
  )
}

// The notebooks either side of this one.
function NotebookNav({ id }: { id: string }) {
  const navigate = useNavigate()
  const { prev, next } = useNotebookSiblings(id)
  const go = (to: string) => void navigate({ to: '/notebook/$notebookId', params: { notebookId: to } })
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous notebook"
        title={prev ? notebookName(prev.title) : undefined}
        disabled={!prev}
        onClick={() => prev && go(prev.id)}
      >
        <ChevronLeft className="rtl:rotate-180" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next notebook"
        title={next ? notebookName(next.title) : undefined}
        disabled={!next}
        onClick={() => next && go(next.id)}
      >
        <ChevronRight className="rtl:rotate-180" />
      </Button>
    </>
  )
}

/** How long a title waits for typing to stop before it's sent. */
const TITLE_IDLE_MS = 600

// A notebook's title, written straight onto the heading. It's sent a moment
// after typing stops, or as the field is left; Enter goes on to the page.
function TitleField({ id, title, className }: ViewProps & { className?: string }) {
  const qc = useQueryClient()
  const [draft, setDraft] = useState(title)
  const editing = useRef(false)
  const sent = useRef(title)
  // Another device's title comes in while this one isn't being typed in.
  useEffect(() => {
    if (!editing.current) {
      setDraft(title)
      sent.current = title
    }
  }, [title])
  const send = useCallback(
    (value: string) => {
      const next = value.replace(/\s+/g, ' ').trim()
      if (next === sent.current) return
      sent.current = next
      void runMutation(qc, renameNotebookMutation(qc, id), next).catch(() => {})
    },
    [qc, id],
  )
  useEffect(() => {
    if (!editing.current || draft === title) return
    const timer = setTimeout(() => send(draft), TITLE_IDLE_MS)
    return () => clearTimeout(timer)
  }, [draft, title, send])
  // It wraps rather than cut a long title short on a phone, growing a line at a time.
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft])
  return (
    <textarea
      ref={field}
      rows={1}
      value={draft}
      aria-label="Notebook title"
      placeholder={UNTITLED}
      maxLength={NOTEBOOK_TITLE_MAX}
      dir="auto"
      autoComplete="off"
      enterKeyHint="next"
      onFocus={() => (editing.current = true)}
      // A title is one line: a pasted line break becomes a space.
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => {
        editing.current = false
        send(draft)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
        e.preventDefault()
        send(draft)
        document.querySelector<HTMLElement>('[data-notebook] .cm-content')?.focus()
      }}
      className={cn(
        'block w-full min-w-0 resize-none overflow-hidden bg-transparent font-[inherit] leading-[inherit] tracking-[inherit] text-inherit outline-none placeholder:text-muted-foreground/60',
        className,
      )}
    />
  )
}

// The page over the whole browser window, with the Timer docked on the right.
// It stays inside the window: no browser full screen, so the tabs and the
// address bar stay where they are. A phone has no room for the ring, so it gets
// the time as a pill at the bottom. The button or Esc outside the page brings
// the app back (Esc inside the page is CodeMirror's, for moving focus on). Portalled to
// <body>, like JustTheTime, so the surface's view-transition stacking context
// can't put the bars on top.
// The assistant (⌘J) stays in reach: on desktop the page stops short of its
// docked panel (--chat-w), which takes the right side from the Timer while it's
// open; on a phone its sheet comes up over the page.
function FullScreen({ id, title, onLeave }: ViewProps & { onLeave: () => void }) {
  const desktop = useIsDesktop()
  const root = useRef<HTMLDivElement>(null)
  const timerId = useId()
  const timer = useTimer()
  const { keepScreenOn, notebookTimer: showTimer } = useFocusPrefs()
  const { open: chatOpen } = useChat()
  // One panel on the right at a time: the assistant's covers the Timer's while it's open.
  const timerShown = showTimer && !chatOpen
  // Closed from inside the panel (its X, Escape or ⌘J), the focus it held would
  // drop to the body, where the next Escape leaves full screen. It comes back here.
  const chatWasOpen = useRef(chatOpen)
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body
    if (chatWasOpen.current && !chatOpen && lost) root.current?.focus()
    chatWasOpen.current = chatOpen
  }, [chatOpen])
  useWakeLock(timer?.status === 'running' && keepScreenOn)
  // Focus moves in, the app behind goes inert so Tab can't wander into it, and
  // leaving puts focus back where it was.
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const shell = document.querySelector<HTMLElement>('[data-app-shell]')
    shell?.toggleAttribute('inert', true)
    root.current?.focus()
    return () => {
      shell?.removeAttribute('inert')
      back?.focus()
    }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !(e.target instanceof Node)) return
      // Nothing focused at all reads as the body.
      if (e.target !== document.body && !root.current?.contains(e.target)) return
      // A menu or sheet opened from here renders inside it, in the top layer,
      // and Escape there closes only that.
      if (e.target instanceof Element && e.target.closest('.cm-editor, [popover]')) return
      onLeave()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onLeave])
  return createPortal(
    <div
      ref={root}
      role="dialog"
      // The docked assistant sits outside it, and has to stay readable.
      aria-modal={!(desktop && chatOpen)}
      aria-label="Notebook"
      tabIndex={-1}
      className="group fixed inset-0 right-(--chat-w,0px) z-50 flex bg-background outline-none animate-fade"
    >
      <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl px-safe pb-32 pt-[max(1rem,env(safe-area-inset-top))] md:px-8 md:pb-16 md:pt-10">
          <div className="mb-6 flex items-end justify-between gap-4">
            <h2 className="min-w-0 flex-1 text-[26px] font-extrabold leading-tight tracking-tight md:text-3xl">
              <TitleField key={id} id={id} title={title} />
            </h2>
            <div className="flex shrink-0 items-center gap-1">
              <NotebookNav id={id} />
              {/* A phone's timer is a small pill that hides while typing, so only the
                  docked one can be put away, and the header keeps its room. */}
              {desktop && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Timer"
                  title={timerShown ? 'Hide timer' : 'Show timer'}
                  aria-expanded={timerShown}
                  aria-controls={timerShown ? timerId : undefined}
                  style={{ '--focus-tone': FOCUS_TONE.timer } as CSSProperties}
                  className={cn(
                    'relative',
                    timerShown ? 'bg-accent text-accent-foreground dark:bg-input/50' : 'text-muted-foreground',
                  )}
                  onClick={() => {
                    // Behind the assistant, it comes back in its place.
                    if (chatOpen) setChatOpen(false)
                    setFocusPrefs({ notebookTimer: !timerShown })
                  }}
                >
                  <Hourglass />
                  {/* Put away while it runs: a still dot says it's still going. */}
                  {!timerShown && timer?.status === 'running' && (
                    <span aria-hidden className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-(--focus-tone)" />
                  )}
                </Button>
              )}
              <Button variant="ghost" size="icon" aria-label="Exit full screen" title="Exit full screen" onClick={onLeave}>
                <Minimize2 />
              </Button>
            </div>
          </div>
          <Page key={id} id={id} title={title} />
        </div>
      </div>
      {desktop ? (
        timerShown && (
          <aside
            id={timerId}
            aria-label="Timer"
            className="flex w-[clamp(23rem,32vw,28rem)] shrink-0 flex-col items-center justify-center-safe overflow-y-auto overscroll-contain border-s bg-sidebar px-6 py-10"
          >
            <DockedTimer timer={timer} />
          </aside>
        )
      ) : (
        <TimerPillBar timer={timer} />
      )}
    </div>,
    document.body,
  )
}

function DockedTimer({ timer }: { timer: TimerState | null }) {
  const { timerSeconds } = useFocusPrefs()
  // One that's gone off counts on from zero, so it ticks as well.
  const now = useNow(timer?.status === 'running' || timer?.status === 'done')
  return timer ? <TimerCountdown timer={timer} now={now} /> : <TimerSetup seconds={timerSeconds} presets={DOCK_PRESETS} />
}

// The phone's Timer: the time and its one or two taps, floating over the page.
// With none running, one tap starts the length the Timer last used.
function TimerPillBar({ timer }: { timer: TimerState | null }) {
  const { timerSeconds } = useFocusPrefs()
  const now = useNow(timer?.status === 'running' || timer?.status === 'done')
  const done = timer?.status === 'done'
  const paused = timer?.status === 'paused'
  const icon = 'size-10 rounded-full'
  return (
    // Out of the way while writing: above a phone's keyboard it would sit on the caret.
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] flex justify-center group-has-[.cm-focused]:hidden">
      <div
        aria-label="Timer"
        role="group"
        style={{ '--focus-tone': FOCUS_TONE.timer } as CSSProperties}
        className="pointer-events-auto flex items-center gap-1 rounded-full border bg-background p-1 shadow-lg"
      >
        {!timer ? (
          <Button
            variant="ghost"
            className="h-10 gap-2 rounded-full px-4"
            disabled={timerSeconds === 0}
            aria-label={`Start a ${formatClock(timerSeconds)} timer`}
            onClick={() => startCountdown(timerSeconds, '')}
          >
            <Play className="size-4 fill-current" />
            <span className="num">{formatClock(timerSeconds)}</span>
          </Button>
        ) : (
          <>
            <span
              role="timer"
              className={cn('num flex items-center gap-2 px-3 text-base font-semibold', paused && 'text-muted-foreground')}
            >
              {!paused && !done && <span aria-hidden className="live-dot size-1.5 rounded-full bg-(--focus-tone)" />}
              {done ? breakOverClock({ endedAt: timer.doneAt }, now) : formatClock(timerLeftAt(timer, now))}
            </span>
            {done ? (
              <Button
                variant="ghost"
                size="icon"
                className={icon}
                aria-label="Again"
                onClick={() => startCountdown(timerSeconds || timer.seconds, timer.label)}
              >
                <RotateCcw />
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                className={icon}
                aria-label={paused ? 'Resume' : 'Pause'}
                onClick={() => commandCountdown(paused ? 'resume' : 'pause')}
              >
                {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
              </Button>
            )}
            <Button variant="ghost" size="icon" className={icon} aria-label="Done" onClick={putAwayCountdown}>
              <Check />
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

// The page itself: the notebook's notes, written straight onto it. It's plain
// text, kept apart from the tasks, so nothing here makes or changes a to-do. A
// selection can go to the assistant (right-click, or ⌘J), which may then edit
// the page, and only the page.
function Page({ id, title }: ViewProps) {
  const { text, edit, save } = useNotebookPage(id)
  return (
    <div data-notebook>
      <MarkdownEditor
        value={text}
        onChange={edit}
        onBlur={save}
        numberTicks
        foldKey={`notebook:${id}`}
        maxLength={NOTEBOOK_PAGE_MAX}
        placeholder="Write anything"
        label="Notes"
        onAsk={(text) => askAssistant({ source: `the notebook “${notebookName(title)}” (id ${id})`, text })}
        className="min-h-[50dvh] pointer-fine:text-[15px] [--md-fold:1rem] [&_.cm-content]:min-h-[50dvh]"
      />
    </div>
  )
}
