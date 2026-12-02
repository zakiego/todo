import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useMatch, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { runMutation, setProjectArchivedMutation, useProjectTree } from '@/hooks/queries'
import { subtreeIds } from '@/lib/project-tree'
import type { Project } from '@/lib/types'

// Archive puts a project away with everything under it: it leaves the sidebar,
// Browse and the pickers, and its tasks stay where they are. A toast offers Undo
// rather than a confirm. Archiving the project on screen (or one above it) leaves
// its page for Today, the way deleting it does.
export function useProjectArchive() {
  const qc = useQueryClient()
  const nav = useNavigate()
  const tree = useProjectTree()
  const onScreenId = useMatch({
    from: '/_app/projects/$projectId',
    shouldThrow: false,
    select: (m) => m.params.projectId,
  })
  return useMemo(() => {
    const setArchived = (id: string, archived: boolean) =>
      runMutation(qc, setProjectArchivedMutation, { id, archived })
    return {
      archive(project: Project) {
        const leaving = onScreenId !== undefined && subtreeIds(tree, project.id).has(onScreenId)
        const write = setArchived(project.id, true)
        if (leaving) nav({ to: '/' })
        const id = toast(`Archived ${project.name}`, {
          action: { label: 'Undo', onClick: () => void setArchived(project.id, false).catch(() => {}) },
        })
        // A failed write rolled back and raised its own toast.
        write.catch(() => toast.dismiss(id))
      },
      unarchive(project: Project) {
        void setArchived(project.id, false).catch(() => {})
      },
    }
  }, [qc, nav, tree, onScreenId])
}
