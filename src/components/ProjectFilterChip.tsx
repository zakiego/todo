import { Inbox, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ProjectDot } from '@/components/pills'
import type { ProjectFilter } from '@/lib/project-filter'
import type { ProjectTree } from '@/lib/project-tree'
import type { Project } from '@/lib/types'

// Says a list is narrowed to one project, under the screen's title, so a short
// list never reads as "that's all there is". One tap shows every project again.
export function ProjectFilterChip({
  filter,
  tree,
  onClear,
}: {
  filter: ProjectFilter
  tree: ProjectTree<Project>
  onClear: () => void
}) {
  const project = filter.kind === 'project' ? tree.byId.get(filter.projectId) : undefined
  const name = project?.name ?? 'Inbox'
  return (
    <div className="-mt-3 mb-5 flex">
      <Button
        variant="secondary"
        size="sm"
        className="max-w-full rounded-full pr-2 pointer-coarse:h-9"
        onClick={onClear}
        aria-label={`Only ${name}. Show all projects`}
      >
        {project ? (
          <ProjectDot color={project.color} />
        ) : (
          <Inbox className="text-muted-foreground" />
        )}
        <span className="truncate">{name}</span>
        <X className="text-muted-foreground" />
      </Button>
    </div>
  )
}
