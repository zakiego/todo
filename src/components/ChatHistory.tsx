import { MessageSquare, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { Skeleton } from '@/components/ui/skeleton'
import { chatThreadsKey, type ChatThreadsData } from '@/hooks/useChat'
import type { ChatThreadSummary } from '@/lib/chat'
import { forgetThread } from '@/lib/chat-store'
import { cn } from '@/lib/utils'
import { removeChatThread } from '@/server/chat'

// Past conversations, newest first. Deleting one hides it at once and only
// reaches the server when its Undo toast closes, like a task.

const DAY = 86_400_000

function when(at: number, now = Date.now()): string {
  const d = new Date(at)
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  if (at >= today.getTime()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (at >= today.getTime() - DAY) return 'Yesterday'
  if (at >= today.getTime() - 6 * DAY) return d.toLocaleDateString(undefined, { weekday: 'short' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function ChatHistory({
  threads,
  loading,
  currentId,
  onOpen,
}: {
  threads: ChatThreadSummary[] | undefined
  loading: boolean
  currentId: string
  onOpen: (id: string) => void
}) {
  const queryClient = useQueryClient()

  function remove(thread: ChatThreadSummary) {
    // Out of the list at once; a refetch brings it back if it's undone.
    queryClient.setQueryData<ChatThreadsData>(chatThreadsKey, (old) =>
      old ? { ...old, threads: old.threads.filter((t) => t.id !== thread.id) } : old,
    )
    forgetThread(thread.id)
    const refresh = () => void queryClient.invalidateQueries({ queryKey: chatThreadsKey })
    let settled = false
    const send = () => {
      if (settled) return
      settled = true
      void removeChatThread({ data: { id: thread.id } })
        .catch(() => toast.error("Couldn't delete that chat."))
        .finally(refresh)
    }
    toast('Chat deleted', {
      action: {
        label: 'Undo',
        onClick: () => {
          settled = true
          refresh()
        },
      },
      onDismiss: send,
      onAutoClose: send,
    })
  }

  const shown = threads ?? []
  if (loading && !threads) {
    return (
      <div className="flex flex-col gap-1 p-3" aria-hidden>
        {['w-40', 'w-52', 'w-32'].map((w) => (
          <div key={w} className="flex h-11 items-center gap-3 px-3">
            <Skeleton className="size-4 rounded" />
            <Skeleton className={cn('h-3', w)} />
          </div>
        ))}
      </div>
    )
  }
  if (!shown.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
        <p className="font-medium">No chats yet</p>
        <p className="text-sm text-muted-foreground">Conversations with the assistant show up here.</p>
      </div>
    )
  }
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-safe-footer" aria-label="Past chats">
      {shown.map((t) => (
        <li key={t.id} className="group/thread relative">
          <button
            type="button"
            onClick={() => onOpen(t.id)}
            aria-current={t.id === currentId ? 'true' : undefined}
            className="flex w-full items-center gap-3 rounded-lg py-2.5 ps-3 pe-11 text-start text-[15px] hover:bg-accent active:bg-accent aria-[current]:bg-accent md:text-sm"
          >
            <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span dir="auto" className="min-w-0 flex-1 truncate">
              {t.title || 'New chat'}
            </span>
            <span className="num shrink-0 text-xs text-muted-foreground">{when(t.updatedAt)}</span>
          </button>
          <button
            type="button"
            onClick={() => remove(t)}
            aria-label={`Delete “${t.title || 'New chat'}”`}
            className="absolute end-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition hover:bg-background hover:text-destructive active:bg-background pointer-fine:opacity-0 pointer-fine:focus-visible:opacity-100 pointer-fine:group-hover/thread:opacity-100"
          >
            <Trash2 className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  )
}
