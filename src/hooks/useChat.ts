// The assistant chat for components: its state, the list of conversations,
// and what a turn needs from the app around it (the clock, what's on screen,
// and refreshing the lists after the assistant changes something).
import { useMemo, useRef, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useMatch } from '@tanstack/react-router'
import {
  mindmapsQuery,
  notebooksQuery,
  pullMindmapFromServer,
  pullNotebookFromServer,
  pullScratchpadFromServer,
  pullTodoPadFromServer,
  useProjectTree,
  useSessionUser,
  useMindmaps,
  useNotebooks,
  useTagMap,
} from '@/hooks/queries'
import type { ChatThreadSummary } from '@/lib/chat'
import { chatFor, subscribeChat, type ChatHooks, type ChatState } from '@/lib/chat-store'
import { refetchLists, taskCollection } from '@/lib/collections'
import { todayISO } from '@/lib/date'
import { mindmapName } from '@/lib/mindmap-tree'
import { notebookName } from '@/lib/notebook'
import { NEW_TASK_DRAFT, readOpenEditor } from '@/lib/task-drafts'
import { pullTimer } from '@/lib/timer-actions'
import { fetchChatThread, fetchChatThreads } from '@/server/chat'

// The server render (AppShell's loading frame) has no account and no storage.
const SERVER_CHAT: ChatState = {
  owner: null,
  open: false,
  history: false,
  threadId: '',
  messages: [],
  loaded: true,
  status: 'idle',
  error: null,
  interrupted: false,
  draft: '',
  quote: null,
}

export function useChat(): ChatState {
  const owner = useSessionUser()?.id ?? null
  return useSyncExternalStore(subscribeChat, () => chatFor(owner), () => SERVER_CHAT)
}

export const chatThreadsKey = ['chat', 'threads'] as const

export interface ChatThreadsData {
  enabled: boolean
  threads: ChatThreadSummary[]
}

/** The conversations, newest first, and whether the assistant is set up. */
export function useChatThreads() {
  return useQuery<ChatThreadsData>({ queryKey: chatThreadsKey, queryFn: () => fetchChatThreads(), staleTime: 60_000 })
}

const SCREENS: Record<string, string> = {
  '/': 'the Today screen',
  '/upcoming': 'the Upcoming screen',
  '/inbox': 'the Inbox',
  '/all': 'the All tasks list',
  '/completed': 'the Completed list',
  '/browse': 'the Browse screen',
  '/tags': 'the list of tags',
  '/settings': 'Settings',
}

/** The notebook on screen (its id), if one is open. */
function useOpenNotebook(): string | undefined {
  return useMatch({ from: '/_app/notebook_/$notebookId', shouldThrow: false, select: (m) => m.params.notebookId })
}

/** The mindmap on screen (its id), if one is open. */
function useOpenMindmap(): string | undefined {
  return useMatch({ from: '/_app/mindmap_/$mindmapId', shouldThrow: false, select: (m) => m.params.mindmapId })
}

/** What the user has open, in words, for the assistant. */
function useScreenDescription(): string | undefined {
  const pathname = useLocation({ select: (l) => l.pathname.replace(/\/+$/, '') || '/' })
  const projectId = useMatch({
    from: '/_app/projects/$projectId',
    shouldThrow: false,
    select: (m) => m.params.projectId,
  })
  const tagId = useMatch({ from: '/_app/tags_/$tagId', shouldThrow: false, select: (m) => m.params.tagId })
  const day = useMatch({ from: '/_app/calendar', shouldThrow: false, select: (m) => m.search.day })
  const notebookId = useOpenNotebook()
  const notebook = useNotebooks().data?.find((n) => n.id === notebookId)
  const mindmapId = useOpenMindmap()
  const mindmap = useMindmaps().data?.find((m) => m.id === mindmapId)
  const project = useProjectTree().byId.get(projectId ?? '')
  const tag = useTagMap().get(tagId ?? '')
  if (project) return `the project “${project.name}” (id ${project.id})`
  if (tag) return `the tasks tagged “${tag.name}” (tag id ${tag.id})`
  if (pathname === '/calendar') return day ? `the Calendar, on ${day}` : 'the Calendar'
  // Named with its id, so the assistant can read and edit that notebook.
  if (notebookId) return `the notebook “${notebookName(notebook?.title ?? '')}” (id ${notebookId})`
  if (pathname === '/notebook') return 'the list of notebooks'
  if (mindmapId) return `the mindmap “${mindmapName(mindmap?.title ?? '')}” (id ${mindmapId})`
  if (pathname === '/mindmap') return 'the list of mindmaps'
  return SCREENS[pathname]
}

const pad = (n: number) => String(n).padStart(2, '0')

export function useChatHooks(): ChatHooks {
  const queryClient = useQueryClient()
  const owner = useSessionUser()?.id ?? null
  const screen = useScreenDescription()
  const latest = useRef(screen)
  latest.current = screen
  const notebookId = useOpenNotebook()
  const openNotebook = useRef(notebookId)
  openNotebook.current = notebookId
  const mindmapId = useOpenMindmap()
  const openMindmap = useRef(mindmapId)
  openMindmap.current = mindmapId
  return useMemo(() => {
    let refresh: ReturnType<typeof setTimeout> | undefined
    return {
      clock: () => {
        const now = new Date()
        return {
          date: todayISO(now),
          time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }
      },
      screen: () => {
        // The task editor, if a task is open in it.
        const key = owner ? readOpenEditor(owner) : null
        const task = key && key !== NEW_TASK_DRAFT ? taskCollection.get(key) : undefined
        const where = latest.current
        if (!task) return where
        const open = `the task “${task.title}” (id ${task.id}) open in the editor`
        return where ? `${where}, with ${open}` : open
      },
      // Several changes in a row refresh once. The Timer, both pads and the
      // notebook or mindmap on screen come along: the assistant can change them too.
      onChanged: () => {
        clearTimeout(refresh)
        refresh = setTimeout(() => {
          void refetchLists()
          pullTimer()
          void pullScratchpadFromServer().catch(() => {})
          void pullTodoPadFromServer().catch(() => {})
          void queryClient.invalidateQueries({ queryKey: notebooksQuery.queryKey })
          if (openNotebook.current) void pullNotebookFromServer(queryClient, openNotebook.current).catch(() => {})
          void queryClient.invalidateQueries({ queryKey: mindmapsQuery.queryKey })
          if (openMindmap.current) void pullMindmapFromServer(queryClient, openMindmap.current).catch(() => {})
          void queryClient.invalidateQueries({ queryKey: ['task'] })
        }, 250)
      },
      loadThread: (id) => fetchChatThread({ data: { id } }),
      // Written into the cached list rather than fetched again: the thread
      // moves to the top, and a new one joins it.
      onSettled: ({ id, title }) =>
        queryClient.setQueryData<ChatThreadsData>(chatThreadsKey, (old) => {
          if (!old) return old
          const known = old.threads.find((t) => t.id === id)
          const thread = { id, title: known?.title ?? title, updatedAt: Date.now() }
          return { ...old, threads: [thread, ...old.threads.filter((t) => t.id !== id)] }
        }),
    }
  }, [queryClient, owner])
}
