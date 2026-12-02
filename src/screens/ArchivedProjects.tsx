import { useMemo } from 'react'
import { Archive, ArchiveRestore } from 'lucide-react'
import { useAllProjects } from '@/hooks/queries'
import { useProjectArchive } from '@/hooks/useProjectArchive'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ProjectDot } from '@/components/pills'
import { Button } from '@/components/ui/button'
import { projectIndent } from '@/lib/constants'
import { buildProjectTree, withoutArchived } from '@/lib/project-tree'
import { cn, formatCount } from '@/lib/utils'

// The projects put away: each archived one with its sub-projects under it,
// which went with it. Unarchive brings one back with everything under it.
export function ArchivedProjects() {
  const all = useAllProjects()
  const { unarchive } = useProjectArchive()
  // Built from the put-away projects alone, so each archived one heads its own
  // group, whatever it sat under.
  const tree = useMemo(() => {
    const shown = new Set(withoutArchived(all).map((p) => p.id))
    return buildProjectTree(all.filter((p) => !shown.has(p.id)))
  }, [all])
  const archived = tree.rows.filter((r) => r.project.archived).length

  return (
    <div>
      <ScreenHeader
        title="Archived"
        subtitle={`${formatCount(archived)} ${archived === 1 ? 'project' : 'projects'}`}
      />
      {tree.rows.length > 0 ? (
        <ul className="divide-y divide-dashed divide-border overflow-hidden rounded-2xl border border-border bg-card px-4">
          {tree.rows.map(({ project: p, depth }) => (
            <li
              key={p.id}
              className="-mx-4 flex min-h-12 items-center gap-3 px-4 py-2"
              style={{ paddingLeft: 16 + projectIndent(depth, 20) }}
            >
              <ProjectDot color={p.color} className="size-2.5" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-[15px]',
                  p.archived ? 'font-medium' : 'text-muted-foreground',
                )}
              >
                {p.name}
              </span>
              {p.archived && (
                // The after: overlay grows the 32px button to a 44px touch target.
                <Button
                  variant="outline"
                  size="sm"
                  className="relative gap-1.5 after:absolute after:-inset-1.5"
                  onClick={() => unarchive(p)}
                >
                  <ArchiveRestore className="size-4" />
                  Unarchive
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={Archive}
          title="Nothing archived"
          description="Archive a project from its menu to put it away without deleting it."
        />
      )}
    </div>
  )
}
