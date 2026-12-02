import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useLiveFocus } from '@/hooks/queries'
import { useTabTitle } from '@/hooks/useTabTitle'
import { useTimer } from '@/hooks/useTimer'
import { audioLocked, ringAlarm } from '@/lib/chime'
import { useNow } from '@/lib/clock'
import { formatClock, formatDuration } from '@/lib/focus'
import { getFocusPrefs } from '@/lib/focus-prefs'
import { timerLeftAt, type TimerState } from '@/lib/timer'
import { finishCountdown, pullTimer } from '@/lib/timer-actions'

/** An end noticed within this long of happening still rings; a later one is quiet. */
const FRESH_MS = 5000
/** And within this long it still gets its toast. Later than that, the cron's push has said it. */
const NEWS_MS = 60_000
/** A hidden tab goes after this long, so another tab on screen gets to ring instead. */
const HIDDEN_WAITS_MS = 500

// Sets the countdown Timer off when it reaches zero, wherever you are in the
// app: the alarm, and away from the Timer screen a toast. A hidden tab rings too
// while its audio is running, as on a desktop, and its timers can be held back up
// to a minute, so it allows for that. It keeps the cron's push as well, for
// whoever isn't in earshot. With its audio stopped, as on a phone, it leaves it
// all to the push, and coming back into view acts on an end that passed meanwhile.
// It also puts the time in the tab's title, unless a focus session is already there,
// and brings over the account's timer whenever the app comes back into view, so a
// timer started, paused or stopped on another device shows here too.
export function TimerRunner() {
  const timer = useTimer()
  useTimerPull()
  useTimerEnd(timer)
  useTimerTitle(timer)
  return null
}

// On opening, on coming back to the tab or the window, and on reconnecting, the
// same moments the task lists refetch.
function useTimerPull() {
  useEffect(() => {
    pullTimer()
    const onVisible = () => {
      if (document.visibilityState === 'visible') pullTimer()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', pullTimer)
    window.addEventListener('online', pullTimer)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', pullTimer)
      window.removeEventListener('online', pullTimer)
    }
  }, [])
}

function useTimerEnd(timer: TimerState | null) {
  const navigate = useNavigate()
  const onTimerScreen = useLocation({ select: (l) => (l.pathname.replace(/\/+$/, '') || '/') === '/timer' })
  // Read when the timer fires, so a change of screen doesn't re-arm it.
  const away = useRef(!onTimerScreen)
  useEffect(() => {
    away.current = !onTimerScreen
  }, [onTimerScreen])

  useEffect(() => {
    if (timer?.status !== 'running') return
    const running = timer
    const end = running.endsAt

    function onEnd() {
      const hidden = document.visibilityState !== 'visible'
      if (hidden && audioLocked()) return
      finishCountdown(running, { keepPush: hidden })
      const { sound, alarmSound } = getFocusPrefs()
      const late = Date.now() - end
      if (sound && late < (hidden ? NEWS_MS : FRESH_MS)) ringAlarm(alarmSound)
      if (!away.current || late >= NEWS_MS) return
      toast("Timer's up", {
        description: running.label || `${formatDuration(running.seconds)} timer`,
        action: { label: 'Open', onClick: () => void navigate({ to: '/timer' }) },
      })
    }

    let handle: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      clearTimeout(handle)
      const wait = document.visibilityState === 'visible' ? 0 : HIDDEN_WAITS_MS
      handle = setTimeout(onEnd, Math.max(0, end - Date.now()) + wait)
    }
    arm()
    const onVisible = () => {
      if (document.visibilityState === 'visible') arm()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(handle)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [timer, navigate])
}

// "04:59 · Pasta" in the tab, and the page's own title back once it's over.
function useTimerTitle(timer: TimerState | null) {
  const focusing = useLiveFocus() !== null
  const live = timer && timer.status !== 'done' && !focusing ? timer : null
  const now = useNow(live?.status === 'running')
  const title = live ? titleOf(live, now) : null
  useTabTitle(live?.id, title)
}

function titleOf(t: TimerState, now: number): string {
  const time = formatClock(timerLeftAt(t, now))
  const name = t.label || 'Timer'
  return t.status === 'paused' ? `Paused ${time} · ${name}` : `${time} · ${name}`
}
