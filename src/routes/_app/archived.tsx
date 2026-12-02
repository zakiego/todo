import { createFileRoute } from '@tanstack/react-router'
import { ArchivedProjects } from '@/screens/ArchivedProjects'

export const Route = createFileRoute('/_app/archived')({
  component: ArchivedProjects,
})
