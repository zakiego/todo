import { createFileRoute } from '@tanstack/react-router'
import { Timer } from '@/screens/Timer'

export const Route = createFileRoute('/_app/timer')({
  component: Timer,
})
