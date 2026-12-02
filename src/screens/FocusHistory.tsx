import { FocusSessionList } from '@/components/FocusSessionList'
import { FocusStats } from '@/components/FocusStats'
import { ScreenHeader } from '@/components/ScreenHeader'
import { useFocusSessions } from '@/hooks/queries'

// Where the Focus timer's sessions add up, one tap from the timer rather than
// under it: the timer screen keeps to the session in front of you. The goal,
// the streak and the week come first, then every session a day at a time.
export function FocusHistory() {
  const { sessions } = useFocusSessions()
  return (
    <div>
      <ScreenHeader subtitle="Focus" title="History" />
      <FocusStats sessions={sessions} />
      <FocusSessionList sessions={sessions} />
    </div>
  )
}
