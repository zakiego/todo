import { createFileRoute } from '@tanstack/react-router'
import { ProjectView } from '@/screens/ProjectView'

export const Route = createFileRoute('/_app/projects/$projectId')({
  component: ProjectRoute,
})

function ProjectRoute() {
  const { projectId } = Route.useParams()
  return <ProjectView projectId={projectId} />
}
