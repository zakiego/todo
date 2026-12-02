import { createFileRoute } from '@tanstack/react-router'
import { AllTasks } from '@/screens/AllTasks'

export const Route = createFileRoute('/_app/all')({
  component: AllTasks,
})
