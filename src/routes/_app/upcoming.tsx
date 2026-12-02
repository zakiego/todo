import { createFileRoute } from '@tanstack/react-router'
import { Upcoming } from '@/screens/Upcoming'

export const Route = createFileRoute('/_app/upcoming')({
  component: Upcoming,
})
