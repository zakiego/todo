import { useEffect } from 'react'
import { useLiveFocus } from '@/hooks/queries'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useTimer } from '@/hooks/useTimer'
import { audioLocked, unlockAudio } from '@/lib/chime'
import { setRunningSound } from '@/lib/running-sound'

// Plays the chosen sound under a running focus session or countdown Timer, on
// whichever screen is up. A break is quiet, and so is a pause.
//
// A page that was reloaded mid-session, or that a phone suspended, has no sound
// until its next tap, so while something should be playing the next tap brings
// it back.
export function SoundRunner() {
  const live = useLiveFocus()
  const timer = useTimer()
  const { sound, runningSound } = useFocusPrefs()
  const running = (live?.kind === 'focus' && live.status === 'running') || timer?.status === 'running'
  const wanted = running && sound ? runningSound : 'none'

  useEffect(() => {
    setRunningSound(wanted)
  }, [wanted, sound])

  useEffect(() => {
    if (wanted === 'none') return
    const wake = () => {
      if (audioLocked()) unlockAudio()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') wake()
    }
    window.addEventListener('pointerdown', wake)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('pointerdown', wake)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [wanted])

  return null
}
