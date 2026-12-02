import { createFileRoute } from '@tanstack/react-router'
import { Browse } from '@/screens/Browse'

export const Route = createFileRoute('/_app/browse')({
  component: Browse,
})
