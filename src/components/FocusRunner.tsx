import { useEffect, useRef } from 'react'
import { useLocation } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { focusCommandMutation, runMutation, useLiveFocus } from '@/hooks/queries'
import { useFocusActions } from '@/hooks/useFocusActions'
import { useTabTitle } from '@/hooks/useTabTitle'
import { playChime } from '@/lib/chime'
import { useNow } from '@/lib/clock'
import { focusCollection, sendFocusTimeUp } from '@/lib/collections'
import { endsAt, focusName, formatDuration, liveClock, nextPhase, pomodorosToday } from '@/lib/focus'
import { getFocusPrefs } from '@/lib/focus-prefs'
import type { FocusSession } from '@/lib/types'

/** An end noticed within this long of happening still rings; a later one is quiet. */
const FRESH_MS = 5000
/**
 * A focus end noticed within this long still gets its toast. Later than that,
 * the cron's push has said it, and the ticking "+" time on the pill says it
 * still.
 */
const NEWS_MS = 60_000

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

// Keeps the live session's clock honest wherever you are in the app, and acts
// when a countdown reaches zero on a page that's on screen: it rings the
// chime, and away from the Focus screen raises a toast that offers what comes
// next. A break ends there. A focus session doesn't: it runs on as overtime
// until you stop it or take a break (which starts by itself at the end, if
// that's set to happen). It also puts the time in the tab's title.
//
// Only a page on screen acts on an end, and on each one once per page load. It
// tells the server it did (ending the break, or acknowledging the focus
// end), so the cron's push doesn't say it again. A background tab leaves it
// to the cron, whose push is what reaches a locked phone.
export function FocusRunner() {
  const live = useLiveFocus()
  useSessionTitle(live)
  useTimeUp(live)
  return null
}

function useTimeUp(live: FocusSession | null) {
  const qc = useQueryClient()
  const actions = useFocusActions()
  const onFocusScreen = useLocation({ select: (l) => (l.pathname.replace(/\/+$/, '') || '/') === '/focus' })
  // Read when the timer fires, so a change of screen doesn't re-arm it.
  const away = useRef(!onFocusScreen)
  useEffect(() => {
    away.current = !onFocusScreen
  }, [onFocusScreen])
  // Once per session: a focus session paused and resumed in overtime has a new
  // end, already past, and that's no news.
  const handled = useRef(new Set<string>())

  useEffect(() => {
    const end = live && endsAt(live)
    if (!live || end === null) return
    const session = live

    // A break ends at its end: the chime while it's news, then the next focus,
    // offered in a toast when the Focus screen isn't showing its own card.
    function breakOver(at: number) {
      void runMutation(qc, focusCommandMutation, { id: session.id, type: 'end', at }).catch(() => {})
      const { sound, alarmSound } = getFocusPrefs()
      if (sound && Date.now() - at < FRESH_MS) playChime('break', alarmSound)
      if (!away.current) return
      const last = focusCollection.toArray
        .filter((s) => s.kind === 'focus')
        .sort((a, b) => b.startedAt - a.startedAt)[0]
      toast("Break's over", {
        action: { label: 'Start focus', onClick: () => actions.startFocus(getFocusPrefs(), last) },
      })
    }

    // A focus countdown's time is up, and it runs on. The chime while it's
    // news, then the break it earned: started by itself when that's set, or
    // offered in a toast when the Focus screen isn't showing its own buttons.
    function timeUp(at: number) {
      const prefs = getFocusPrefs()
      const now = Date.now()
      if (prefs.sound && now - at < FRESH_MS) playChime('focus', prefs.alarmSound)
      // It isn't finished yet, but it will count as a pomodoro once it is.
      const others = focusCollection.toArray.filter((s) => s.id !== session.id)
      const pomodoros = pomodorosToday(others, at) + 1
      const phase = nextPhase('focus', pomodoros, prefs)
      // Backdated to the end, as long as the break would still be running.
      // Starting it ends the focus there, at its planned length.
      if (prefs.autoStartBreak && now - at < phase.seconds * 1000) {
        actions.startBreak(prefs, pomodoros, at)
        if (away.current) toast('Focus done', { description: `${phase.label} until ${clockTime(at + phase.seconds * 1000)}` })
        return
      }
      if (now - at >= NEWS_MS) return
      sendFocusTimeUp(session.id, at)
      if (!away.current) return
      const name = focusName(session)
      const length = formatDuration(session.plannedSeconds ?? 0)
      toast("Time's up", {
        description: `${name ? `${length} on ${name}` : `${length} of focus`}. Still counting.`,
        action: { label: `Start ${phase.label.toLowerCase()}`, onClick: () => actions.startBreak(getFocusPrefs(), pomodoros) },
      })
    }

    function onEnd() {
      if (document.visibilityState !== 'visible' || handled.current.has(session.id)) return
      handled.current.add(session.id)
      if (session.kind === 'break') breakOver(end!)
      else timeUp(end!)
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    // A hidden tab's timers are held back, so coming into view re-arms it,
    // which acts straight away on an end that passed meanwhile.
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(onEnd, Math.max(0, end - Date.now()))
    }
    arm()
    const onVisible = () => {
      if (document.visibilityState === 'visible') arm()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [live, qc, actions])
}

// "12:34 · Write the report" in the tab while a session is live ("+02:10 · …"
// in overtime), and the page's own title back once it isn't.
function useSessionTitle(live: FocusSession | null) {
  const now = useNow(live?.status === 'running')
  const title = live ? sessionTitle(live, now) : null
  useTabTitle(live?.id, title)
}

function sessionTitle(s: FocusSession, now: number): string {
  const time = liveClock(s, now)
  const name = focusName(s) || (s.kind === 'break' ? 'Break' : 'Focus')
  return s.status === 'paused' ? `Paused ${time} · ${name}` : `${time} · ${name}`
}
