import { FocusSessionList } from '@/components/FocusSessionList'
import { TimerStats } from '@/components/FocusStats'
import { ScreenHeader } from '@/components/ScreenHeader'
import { useFocusSessions } from '@/hooks/queries'

// The Timer's runs, the way Focus's history shows its sessions: the week up
// top, then every finished run a day at a time, with how long it ran against
// what it was set for and the notes it took.
export function TimerHistory() {
  const { sessions } = useFocusSessions()
  return (
    <div>
      <ScreenHeader subtitle="Timer" title="History" />
      <TimerStats sessions={sessions} />
      <FocusSessionList sessions={sessions} kind="timer" />
    </div>
  )
}
