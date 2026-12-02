import { createContext, useContext, useMemo, useRef, useState } from 'react'
import { useMatch, useNavigate } from '@tanstack/react-router'
import { FolderTree } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useCreateProject, useDeleteProject, useProjectTree, useTags, useUpdateProject } from '@/hooks/queries'
import { saveFailure } from '@/lib/errors'
import { PROJECT_NAME_MAX } from '@/lib/constants'
import type { Project } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ColorSwatches, ProjectTreePicker } from './pickers'

type DialogState = (
  | { kind: 'create'; parentId: string | null }
  | { kind: 'edit' | 'delete'; project: Project }
) & { open: boolean; key: number }

interface ProjectDialogs {
  /** New project, as a sub-project of `parentId` when given. */
  create: (opts?: { parentId?: string | null }) => void
  edit: (project: Project) => void
  remove: (project: Project) => void
}

const Ctx = createContext<ProjectDialogs>({ create: () => {}, edit: () => {}, remove: () => {} })
export const useProjectDialogs = () => useContext(Ctx)

// The create, edit and delete dialogs for any project, opened from anywhere (its
// page, the sidebar, Browse, a project's menu). They live up here rather than
// next to the project's row because an optimistic delete drops the row at once,
// and a dialog inside it would unmount mid-request: no spinner, and no error if
// the delete rolls back. Create lives here too, so a row's menu can open it for
// a sub-project.
export function ProjectDialogsProvider({ children }: { children: React.ReactNode }) {
  // The state stays set while a dialog closes so its exit animation still has
  // content. `key` remounts the dialog on every open, so the form starts fresh,
  // or from the project's current name, color and parent.
  const [state, setState] = useState<DialogState | null>(null)
  const opens = useRef(0)
  const value = useMemo<ProjectDialogs>(
    () => ({
      create: (opts) =>
        setState({ kind: 'create', parentId: opts?.parentId ?? null, open: true, key: ++opens.current }),
      edit: (project) => setState({ kind: 'edit', project, open: true, key: ++opens.current }),
      remove: (project) => setState({ kind: 'delete', project, open: true, key: ++opens.current }),
    }),
    [],
  )
  const onOpenChange = (open: boolean) => setState((s) => (s ? { ...s, open } : s))
  return (
    <Ctx.Provider value={value}>
      {children}
      {state?.kind === 'create' && (
        <ProjectFormDialog key={state.key} open={state.open} onOpenChange={onOpenChange} parentId={state.parentId} />
      )}
      {state?.kind === 'edit' && (
        <ProjectFormDialog key={state.key} open={state.open} onOpenChange={onOpenChange} project={state.project} />
      )}
      {state?.kind === 'delete' && (
        <DeleteProjectDialog key={state.key} open={state.open} onOpenChange={onOpenChange} project={state.project} />
      )}
    </Ctx.Provider>
  )
}

function ProjectFormDialog({
  open,
  onOpenChange,
  project,
  parentId: initialParentId = null,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** The project to edit; omit to create one. */
  project?: Project
  /** Where a new project goes: under this project, or the top level. */
  parentId?: string | null
}) {
  const tree = useProjectTree()
  const create = useCreateProject()
  const update = useUpdateProject()
  const parentColor = (id: string | null) => (id && tree.byId.get(id)?.color) || 'amber'
  const [name, setName] = useState(project?.name ?? '')
  const [parentId, setParentId] = useState(project ? project.parentId : initialParentId)
  // A new sub-project starts in its parent's color, and follows the parent
  // picker until a color is picked by hand.
  const [color, setColor] = useState(project?.color ?? parentColor(initialParentId))
  const [colorPicked, setColorPicked] = useState(false)
  const saving = create.isPending || update.isPending
  const failure = create.error ?? update.error
  function pickParent(id: string | null) {
    setParentId(id)
    if (!project && !colorPicked) setColor(parentColor(id))
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || saving) return
    try {
      if (project) {
        await update.mutateAsync({
          id: project.id,
          name: name.trim(),
          color,
          // Only a move goes through the server's parent checks.
          parentId: parentId !== project.parentId ? parentId : undefined,
        })
      } else {
        await create.mutateAsync({ name: name.trim(), color, parentId })
      }
    } catch {
      return // stay open; the error line explains and the button can retry
    }
    onOpenChange(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        // Don't carry a failed attempt's error into the next time it opens.
        if (!o) {
          create.reset()
          update.reset()
        }
        onOpenChange(o)
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{project ? 'Edit project' : parentId ? 'New sub-project' : 'New project'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Project name"
              maxLength={PROJECT_NAME_MAX}
              enterKeyHint="done"
            />
            {name.length >= PROJECT_NAME_MAX && (
              <p className="text-xs text-muted-foreground">A project name can be up to {PROJECT_NAME_MAX} characters.</p>
            )}
          </div>
          <ColorSwatches
            value={color}
            onChange={(key) => {
              setColor(key)
              setColorPicked(true)
            }}
          />
          {failure && (
            <p role="alert" className="text-xs text-destructive">
              {saveFailure(failure)}
            </p>
          )}
          {/* Where it goes sits next to the save button, as in the task editor. */}
          <div className="flex items-center gap-2">
            <ProjectTreePicker
              value={parentId}
              onChange={pickParent}
              tree={tree}
              moving={project?.id}
              label="Parent project"
              none={{ label: 'No parent', icon: FolderTree }}
            />
            <Button
              type="submit"
              disabled={!name.trim() || saving}
              className={cn('ml-auto', saving && 'disabled:opacity-100')}
            >
              {saving && <Spinner />}
              {saving ? (project ? 'Saving…' : 'Creating…') : project ? 'Save' : 'Create project'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// Leaves the project's page for Today once it's gone, but only when that page is
// the one on screen: deleting another project from the sidebar stays put.
function DeleteProjectDialog({
  open,
  onOpenChange,
  project,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  project: Project
}) {
  const nav = useNavigate()
  const del = useDeleteProject()
  const tree = useProjectTree()
  const onScreenId = useMatch({
    from: '/_app/projects/$projectId',
    shouldThrow: false,
    select: (m) => m.params.projectId,
  })
  // Its sub-projects and its tags move up a level, like the server does.
  const hasChildren = tree.childrenByParent.has(project.id)
  const hasTags = useTags().some((t) => t.projectId === project.id)
  const parentId = tree.parentOf.get(project.id)
  const parent = parentId ? tree.byId.get(parentId) : undefined
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) del.reset()
        onOpenChange(o)
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete {project.name}?</DialogTitle>
          <DialogDescription>
            Its tasks won't be deleted. They move to your Inbox.
            {hasChildren && ` Its sub-projects move up to ${parent?.name ?? 'the top level'}.`}
            {hasTags && (parent ? ` Its tags move to ${parent.name}.` : ' Its tags become universal.')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={del.isPending}
            className={cn(del.isPending && 'disabled:opacity-100')}
            onClick={async () => {
              try {
                await del.mutateAsync({ id: project.id })
              } catch {
                return // the project rolls back into the list; the button can retry
              }
              onOpenChange(false)
              if (onScreenId === project.id) nav({ to: '/' })
            }}
          >
            {del.isPending && <Spinner />}
            {del.isPending ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
