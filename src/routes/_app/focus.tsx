import { createFileRoute } from '@tanstack/react-router'
import { Focus } from '@/screens/Focus'
import { preloadFocus } from '@/lib/collections'

export const Route = createFileRoute('/_app/focus')({
  // The sessions load alongside the app, but this screen waits for them: its
  // Start has to know whether a session is already live somewhere.
  loader: ({ context }) => preloadFocus(context.user?.id),
  component: Focus,
})
