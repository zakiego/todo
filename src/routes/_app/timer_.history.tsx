import { createFileRoute } from '@tanstack/react-router'
import { TimerHistory } from '@/screens/TimerHistory'
import { preloadFocus } from '@/lib/collections'

// /timer/history, beside the Timer rather than inside it (the trailing _ keeps
// it out of /timer's layout). The runs live in the focus collection.
export const Route = createFileRoute('/_app/timer_/history')({
  loader: ({ context }) => preloadFocus(context.user?.id),
  component: TimerHistory,
})
