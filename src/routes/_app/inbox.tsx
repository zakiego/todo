import { createFileRoute } from '@tanstack/react-router'
import { Inbox } from '@/screens/Inbox'

export const Route = createFileRoute('/_app/inbox')({
  component: Inbox,
})
