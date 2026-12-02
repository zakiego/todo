import { createContext, useContext, useMemo, useRef, useState } from 'react'
import { useMatch, useNavigate } from '@tanstack/react-router'
import { Globe } from 'lucide-react'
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
import { useCreateTag, useDeleteTag, useProjectTree, useTags, useTasks, useUpdateTag } from '@/hooks/queries'
import { projectColor } from '@/lib/constants'
import { saveFailure } from '@/lib/errors'
import { TAG_NAME_MAX, defaultTagColor, normTagName, tagKey } from '@/lib/tags'
import type { Tag } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ColorSwatches, ProjectTreePicker } from './pickers'

type DialogState = (
  | { kind: 'create'; projectId: string | null }
  | { kind: 'edit' | 'delete'; tag: Tag }
) & { open: boolean; key: number }

interface TagDialogs {
  /** New tag, in `projectId`'s scope when given, else universal. */
  create: (opts?: { projectId?: string | null }) => void
  edit: (tag: Tag) => void
  remove: (tag: Tag) => void
}

const Ctx = createContext<TagDialogs>({ create: () => {}, edit: () => {}, remove: () => {} })
export const useTagDialogs = () => useContext(Ctx)

// The create, edit and delete dialogs for any tag, opened from anywhere (the
// tag list, a tag's page, a project's menu). Up here for the same reason as the
// project dialogs: an optimistic delete drops the row that opened it at once.
export function TagDialogsProvider({ children }: { children: React.ReactNode }) {
  // The state stays set while a dialog closes, for its exit animation; `key`
  // remounts it on every open, so the form starts from the tag as it is now.
  const [state, setState] = useState<DialogState | null>(null)
  const opens = useRef(0)
  const value = useMemo<TagDialogs>(
    () => ({
      create: (opts) =>
        setState({ kind: 'create', projectId: opts?.projectId ?? null, open: true, key: ++opens.current }),
      edit: (tag) => setState({ kind: 'edit', tag, open: true, key: ++opens.current }),
      remove: (tag) => setState({ kind: 'delete', tag, open: true, key: ++opens.current }),
    }),
    [],
  )
  const onOpenChange = (open: boolean) => setState((s) => (s ? { ...s, open } : s))
  return (
    <Ctx.Provider value={value}>
      {children}
      {state?.kind === 'create' && (
        <TagFormDialog key={state.key} open={state.open} onOpenChange={onOpenChange} projectId={state.projectId} />
      )}
      {state?.kind === 'edit' && (
        <TagFormDialog key={state.key} open={state.open} onOpenChange={onOpenChange} tag={state.tag} />
      )}
      {state?.kind === 'delete' && (
        <DeleteTagDialog key={state.key} open={state.open} onOpenChange={onOpenChange} tag={state.tag} />
      )}
    </Ctx.Provider>
  )
}

function TagFormDialog({
  open,
  onOpenChange,
  tag,
  projectId: initialProjectId = null,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** The tag to edit; omit to create one. */
  tag?: Tag
  /** A new tag's scope: this project, or universal. */
  projectId?: string | null
}) {
  const tree = useProjectTree()
  const tags = useTags()
  const create = useCreateTag()
  const update = useUpdateTag()
  const [name, setName] = useState(tag?.name ?? '')
  const [projectId, setProjectId] = useState(tag ? tag.projectId : initialProjectId)
  // A new tag's color follows its name, as a tag made in the editor's picker
  // would get, until one is picked by hand.
  const [picked, setPicked] = useState<string | null>(tag?.color ?? null)
  const color = picked ?? defaultTagColor(name)
  const clean = normTagName(name)
  const scopeName = projectId ? (tree.byId.get(projectId)?.name ?? 'that project') : null
  // Names are unique per scope, so say so before the server has to.
  const clash =
    !!clean &&
    tags.some((t) => t.id !== tag?.id && t.projectId === projectId && tagKey(t.name) === tagKey(clean))
  const saving = create.isPending || update.isPending
  const failure = create.error ?? update.error
  const tooLong = clean.length > TAG_NAME_MAX
  const ready = !!clean && !tooLong && !clash
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || saving) return
    try {
      if (tag) {
        await update.mutateAsync({
          id: tag.id,
          name: clean !== tag.name ? clean : undefined,
          color: color !== tag.color ? color : undefined,
          projectId: projectId !== tag.projectId ? projectId : undefined,
        })
      } else {
        await create.mutateAsync({ name: clean, color, projectId })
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
          <DialogTitle>{tag ? 'Edit tag' : 'New tag'}</DialogTitle>
          <DialogDescription>
            {projectId
              ? `Offered on ${scopeName} and its sub-projects. Any task can still carry it.`
              : 'Universal: offered on every task.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <span aria-hidden className="text-lg font-semibold" style={{ color: projectColor(color).dot }}>
              #
            </span>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Tag name"
              maxLength={TAG_NAME_MAX + 1}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              aria-invalid={clash || undefined}
            />
          </div>
          <ColorSwatches value={color} onChange={setPicked} />
          {(clash || tooLong) && (
            <p role="alert" className="text-xs text-destructive">
              {tooLong
                ? `A tag name can be up to ${TAG_NAME_MAX} characters.`
                : `There's already a ${scopeName ? `#${clean} in ${scopeName}` : `universal #${clean}`}.`}
            </p>
          )}
          {failure && !clash && (
            <p role="alert" className="text-xs text-destructive">
              {saveFailure(failure)}
            </p>
          )}
          {/* Where it belongs sits next to the save button, as in the project dialog. */}
          <div className="flex items-center gap-2">
            <ProjectTreePicker
              value={projectId}
              onChange={setProjectId}
              tree={tree}
              label="Scope"
              none={{ label: 'Universal', icon: Globe }}
            />
            <Button
              type="submit"
              disabled={!ready || saving}
              className={cn('ml-auto', saving && 'disabled:opacity-100')}
            >
              {saving && <Spinner />}
              {saving ? (tag ? 'Saving…' : 'Creating…') : tag ? 'Save' : 'Create tag'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// Leaves the tag's page for the tag list once it's gone, but only when that
// page is the one on screen.
function DeleteTagDialog({
  open,
  onOpenChange,
  tag,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  tag: Tag
}) {
  const nav = useNavigate()
  const onScreenId = useMatch({ from: '/_app/tags_/$tagId', shouldThrow: false, select: (m) => m.params.tagId })
  const del = useDeleteTag()
  const { tasks } = useTasks()
  const carrying = tasks.filter((t) => t.tagIds.includes(tag.id))
  const openCount = carrying.filter((t) => !t.completed).length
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
          <DialogTitle>Delete #{tag.name}?</DialogTitle>
          <DialogDescription>
            {carrying.length
              ? `It comes off ${carrying.length} ${carrying.length === 1 ? 'task' : 'tasks'}` +
                (openCount && openCount < carrying.length ? ` (${openCount} open)` : '') +
                ', and repeating tasks stop adding it. The tasks stay.'
              : 'No task carries it.'}
          </DialogDescription>
        </DialogHeader>
        {del.error && (
          <p role="alert" className="text-xs text-destructive">
            {saveFailure(del.error)}
          </p>
        )}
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
                await del.mutateAsync({ id: tag.id })
              } catch {
                return // the tag rolls back into the list; the button can retry
              }
              onOpenChange(false)
              if (onScreenId === tag.id) nav({ to: '/tags' })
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
