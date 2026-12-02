import { useCallback, useSyncExternalStore } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Copy, MoreHorizontal, Network, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ActionMenu, PressMenu } from '@/components/ActionMenu'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { MindmapCanvas } from '@/components/mindmap/MindmapCanvas'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { createMindmap, deleteMindmapMutation, runMutation, useMindmaps } from '@/hooks/queries'
import { useMindmapDoc } from '@/hooks/useMindmapDoc'
import { useNow } from '@/lib/clock'
import { getHiddenMindmaps, hideMindmap, subscribeHiddenMindmaps, unhideMindmap } from '@/lib/mindmap'
import { countNodes, mindmapName, toOutline } from '@/lib/mindmap-tree'
import { editedLabel } from '@/lib/notebook'
import { cn, formatCount } from '@/lib/utils'

const ideas = (n: number) => `${formatCount(n)} ${n === 1 ? 'idea' : 'ideas'}`

// The mindmaps, the last changed first, each its title and its first ideas in a
// line. A new one opens at once, ready to write in.
export function MindmapList() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data: maps, isPending, isError, refetch } = useMindmaps()
  const remove = useDeleteMindmap()
  const now = useNow(false)
  const open = () => void navigate({ to: '/mindmap/$mindmapId', params: { mindmapId: createMindmap(qc) } })
  return (
    <div>
      <ScreenHeader
        subtitle={maps?.length ? `${formatCount(maps.length)} ${maps.length === 1 ? 'map' : 'maps'}` : undefined}
        title="Mindmaps"
        action={
          <Button variant="ghost" size="sm" onClick={open}>
            <Plus />
            New
          </Button>
        }
      />
      {maps?.length ? (
        <ul className="overflow-hidden rounded-2xl border border-border bg-card">
          {maps.map((m) => (
            <li key={m.id} className="border-b border-border last:border-b-0">
              <PressMenu
                title={mindmapName(m.title)}
                heading={mindmapName(m.title)}
                groups={[[{ label: 'Delete', icon: <Trash2 />, destructive: true, onSelect: () => remove(m.id, m.title) }]]}
              >
                <Link
                  to="/mindmap/$mindmapId"
                  params={{ mindmapId: m.id }}
                  className="flex items-center gap-3 px-4 py-3 select-none hover:bg-accent/60 active:bg-accent [-webkit-touch-callout:none]"
                >
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className={cn('block truncate text-[15px] font-semibold', !m.title && 'text-muted-foreground')}>
                      {mindmapName(m.title)}
                    </span>
                    <span dir="auto" className="block truncate text-[13px] text-muted-foreground">
                      {m.preview || 'Empty'}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[13px] text-muted-foreground">{editedLabel(m.updatedAt, now)}</span>
                </Link>
              </PressMenu>
            </li>
          ))}
        </ul>
      ) : isPending ? null : isError ? (
        <EmptyState
          icon={Network}
          title="Couldn't load your mindmaps"
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={Network}
          title="No mindmaps yet"
          action={
            <Button onClick={open}>
              <Plus />
              New mindmap
            </Button>
          }
        />
      )}
    </div>
  )
}

/** Delete a map behind an Undo toast: it goes from the list at once, and from the server when the toast closes. */
function useDeleteMindmap() {
  const qc = useQueryClient()
  return useCallback(
    (id: string, title: string) => {
      hideMindmap(id)
      let settled = false
      const send = () => {
        if (settled) return
        settled = true
        void runMutation(qc, deleteMindmapMutation(qc, id), undefined)
          .then(() => unhideMindmap(id))
          .catch(() => unhideMindmap(id))
      }
      toast(`Deleted “${mindmapName(title)}”`, {
        action: {
          label: 'Undo',
          onClick: () => {
            settled = true
            unhideMindmap(id)
          },
        },
        onDismiss: send,
        onAutoClose: send,
      })
    },
    [qc],
  )
}

// One map: its canvas under a header that names it. The title is the idea in
// the centre, so it's written there, not in the header.
export function MindmapView({ id }: { id: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const remove = useDeleteMindmap()
  const { data: maps } = useMindmaps()
  const hidden = useSyncExternalStore(subscribeHiddenMindmaps, getHiddenMindmaps, getHiddenMindmaps)
  const { doc, change, status, retry } = useMindmapDoc(id)
  const listed = maps?.find((m) => m.id === id)
  if (maps && !listed && !hidden.has(id)) {
    return (
      <EmptyState
        icon={Network}
        title="This mindmap isn't here"
        description="It may have been deleted on another device."
        action={
          <Button variant="outline" render={<Link to="/mindmap" />}>
            All mindmaps
          </Button>
        }
      />
    )
  }
  const title = doc.title || listed?.title || ''
  const count = countNodes(doc.nodes)
  const del = () => {
    void navigate({ to: '/mindmap' })
    remove(id, title)
  }
  const create = () => void navigate({ to: '/mindmap/$mindmapId', params: { mindmapId: createMindmap(qc) } })
  const copyOutline = () => {
    const text = `${mindmapName(doc.title)}\n${toOutline(doc.nodes)}`.trimEnd()
    navigator.clipboard.writeText(text).then(
      () => toast('Copied as a list'),
      () => toast("Couldn't copy"),
    )
  }
  // The page is the header over the canvas, filling the window: a title that
  // wraps takes its line from the canvas, not past the bottom of the screen.
  return (
    <div className="flex h-[calc(100dvh-var(--topbar-h)-7.5rem-env(safe-area-inset-bottom))] min-h-[28rem] flex-col md:h-[calc(100dvh-6.5rem)]">
      <ScreenHeader
        className="mb-4"
        subtitle={
          <span className="flex items-center gap-1.5">
            <Link to="/mindmap" className="hover:text-foreground">
              Mindmaps
            </Link>
            {count > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{ideas(count)}</span>
              </>
            )}
          </span>
        }
        title={mindmapName(title)}
        action={
          <ActionMenu
            title="Mindmap"
            heading={mindmapName(title)}
            groups={[
              [
                { label: 'Copy as list', icon: <Copy />, onSelect: copyOutline, disabled: count === 0 },
                { label: 'New mindmap', icon: <Plus />, onSelect: create },
              ],
              [{ label: 'Delete mindmap', icon: <Trash2 />, destructive: true, onSelect: del }],
            ]}
          >
            <Button variant="ghost" size="icon" aria-label="More">
              <MoreHorizontal />
            </Button>
          </ActionMenu>
        }
      />
      {status === 'ready' ? (
        <MindmapCanvas key={id} doc={doc} onChange={change} className="min-h-0 flex-1" />
      ) : status === 'error' ? (
        <EmptyState
          icon={Network}
          title="Couldn't load this mindmap"
          action={
            <Button variant="outline" onClick={retry}>
              Try again
            </Button>
          }
        />
      ) : (
        <Skeleton className="min-h-0 flex-1 rounded-2xl" />
      )}
    </div>
  )
}
