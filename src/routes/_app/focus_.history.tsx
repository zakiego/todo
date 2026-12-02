import { createFileRoute } from '@tanstack/react-router'
import { FocusHistory } from '@/screens/FocusHistory'
import { preloadFocus } from '@/lib/collections'

// /focus/history, beside the timer rather than inside it (the trailing _ keeps
// it out of /focus's layout).
export const Route = createFileRoute('/_app/focus_/history')({
  loader: ({ context }) => preloadFocus(context.user?.id),
  component: FocusHistory,
})
