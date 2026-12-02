import { createFileRoute } from '@tanstack/react-router'
import { Completed } from '@/screens/Completed'

export const Route = createFileRoute('/_app/completed')({
  component: Completed,
})
