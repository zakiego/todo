import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { sessionQuery } from '@/hooks/queries'
import { signOut } from '@/lib/auth-client'
import { forgetChat } from '@/lib/chat-store'
import { clearCache } from '@/lib/collections'
import { forgetFolds } from '@/lib/fold-memory'
import { forgetCachedEvents } from '@/lib/google-calendar'
import { forgetMindmaps } from '@/lib/mindmap'
import { forgetNotebook } from '@/lib/notebook'
import { scratchpad, todoPad } from '@/lib/scratchpad'
import { clearServiceWorkerCache } from '@/lib/service-worker'
import { clearDrafts } from '@/lib/task-drafts'
import { setTimer } from '@/lib/timer'

// Sign out, then mark the cached session as signed out. The root beforeLoad reads
// that cache, so without this it would still see the user and bounce /login back
// to the app. Any in-flight background refetch is cancelled first so it can't
// write the old user back. The local task snapshot, any unsaved drafts and the
// Focus pads, the Notebook's pages and which lines are folded, the calendar's events and the countdown Timer go too, so the tasks don't stay on the device. `pending` spans the
// whole hop so whatever triggered it can show a spinner.
export function useSignOut() {
  const queryClient = useQueryClient()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  async function run() {
    if (pending) return
    setPending(true)
    try {
      await signOut()
      clearCache()
      clearDrafts()
      forgetCachedEvents()
      scratchpad.forget()
      todoPad.forget()
      forgetNotebook()
      forgetFolds()
      forgetMindmaps()
      forgetChat()
      setTimer(null)
      clearServiceWorkerCache()
      queryClient.removeQueries({ queryKey: ['google-calendar'] })
      await queryClient.cancelQueries({ queryKey: sessionQuery.queryKey })
      queryClient.setQueryData(sessionQuery.queryKey, null)
      await router.invalidate()
      await router.navigate({ to: '/login' })
    } finally {
      setPending(false)
    }
  }
  return { signOut: run, pending }
}
