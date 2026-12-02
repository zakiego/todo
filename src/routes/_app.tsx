import { useEffect } from 'react'
import { Outlet, createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { AppShell } from '@/components/AppShell'
import { DragLayer } from '@/components/DragLayer'
import { FocusRunner } from '@/components/FocusRunner'
import { ProjectDialogsProvider } from '@/components/ProjectDialogs'
import { SoundRunner } from '@/components/SoundRunner'
import { TagDialogsProvider } from '@/components/TagDialogs'
import { TimerRunner } from '@/components/TimerRunner'
import { ScreenSkeleton } from '@/components/ScreenSkeleton'
import { TaskEditorProvider, useTaskEditor } from '@/components/TaskEditorProvider'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { useTasks } from '@/hooks/queries'
import { useAppBadge } from '@/hooks/useAppBadge'
import { useScreenContext } from '@/hooks/useScreenContext'
import { preloadData } from '@/lib/collections'
import { isSimpleInterface, simpleAllows } from '@/lib/interface'

// Authenticated app layout. The root route's beforeLoad already redirects signed-
// out visitors to /login, so everything under here can assume a user.
//
// The TanStack DB collections (tasks + projects) are client-only, running their
// sync on the server hangs, so the whole authenticated app opts out of SSR and
// preloads them in the loader, making each screen's data ready before it paints.
// Auth is still gated server-side by the root route's beforeLoad.
export const Route = createFileRoute('/_app')({
  ssr: false,
  // Two ways in from outside the app: ?new=1 opens a blank editor (the home
  // screen's "New task" shortcut in manifest.webmanifest), and ?task=<id> opens
  // one task (what a reminder's notification links to).
  validateSearch: (search: Record<string, unknown>): { new?: true; task?: string } => ({
    ...(search.new === '1' || search.new === 1 || search.new === true ? { new: true as const } : {}),
    ...(typeof search.task === 'string' && search.task ? { task: search.task } : {}),
  }),
  // The Simple interface is one screen (and Settings): a link, a reminder or a
  // typed URL to anything else lands on its list. Client-only, like the route.
  beforeLoad: ({ location }) => {
    if (isSimpleInterface() && !simpleAllows(location.pathname)) throw redirect({ to: '/' })
  },
  loader: ({ context }) => preloadData(context.user?.id),
  // The pending UI is also the server render, so it's already on screen when the
  // loader starts. Show it with no delay and no minimum: the router otherwise
  // withholds it for up to a second (coming in from /login, that's a frozen
  // screen), and a load served from the local cache should swap to the app the
  // moment it's ready.
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: AppLoading,
  errorComponent: AppUnavailable,
  component: AppLayout,
})

// Shown while the collections load: the real app frame with placeholder rows
// where the data goes. It's also what the server renders for this client-only
// subtree, so the first paint already looks like the app, and when the data
// lands only the placeholders change.
function AppLoading() {
  return (
    <AppShell loading>
      <ScreenSkeleton />
    </AppShell>
  )
}

// The loader only fails when the collections can't load at all: a first open
// with no signal, or one where the cached snapshot was dropped by a types
// change. The shell is already cached by then, so say why it's empty instead of
// leaving the placeholder rows shimmering forever.
function AppUnavailable() {
  const router = useRouter()
  return (
    <AppShell loading>
      <div className="mx-auto max-w-sm py-16 text-center">
        <p className="text-sm text-muted-foreground">
          You're offline and your tasks aren't on this device yet. Connect once and they'll be here from
          then on.
        </p>
        <Button variant="outline" className="mt-4" onClick={() => void router.invalidate()}>
          Try again
        </Button>
      </div>
    </AppShell>
  )
}

function AppLayout() {
  return (
    <TaskEditorProvider>
      <ProjectDialogsProvider>
        <TagDialogsProvider>
          <AppShell>
            <Outlet />
          </AppShell>
        </TagDialogsProvider>
      </ProjectDialogsProvider>
      <EditorFromUrl />
      <AppBadge />
      {/* Ends a focus session on time, on whichever screen is up. */}
      <FocusRunner />
      {/* Rings the countdown Timer on time, on whichever screen is up. */}
      <TimerRunner />
      {/* Plays the ticking, or the rain, under whatever's running. */}
      <SoundRunner />
      {/* The card that follows the pointer while a row is dragged onto another
          task. Outside the shell, so it clears the sticky bars. */}
      <DragLayer />
      {/* Undo and save-failure toasts. They sit above the phone's tab bar
          (--toast-rest in app.css), or the keyboard when a sheet has one up. */}
      <Toaster
        position="bottom-center"
        offset={{ bottom: TOAST_BOTTOM }}
        mobileOffset={{ bottom: TOAST_BOTTOM }}
      />
    </TaskEditorProvider>
  )
}

// Worked out on the toaster itself, which is where KeyboardInset writes --kb.
const TOAST_BOTTOM = 'max(var(--toast-rest), calc(var(--kb, 0px) + 1rem))'

// Opens the editor for ?new=1 or ?task=<id> and drops the parameter again, so a
// reload (or going back) doesn't open it a second time.
function EditorFromUrl() {
  const wantsNew = Route.useSearch({ select: (s) => s.new === true })
  const wantsTask = Route.useSearch({ select: (s) => s.task })
  const { tasks } = useTasks()
  const { open } = useTaskEditor()
  const { defaults } = useScreenContext()
  const navigate = useNavigate()
  useEffect(() => {
    if (!wantsNew && !wantsTask) return
    const task = wantsTask ? tasks.find((t) => t.id === wantsTask) : undefined
    // Wait for the collection: a notification can open the app cold.
    if (wantsTask && !task && tasks.length === 0) return
    if (task) open({ task })
    else if (wantsNew) open({ defaults })
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => ({ ...prev, new: undefined, task: undefined }),
      replace: true,
      // Tidying the URL isn't a screen change; leave the scroll alone.
      resetScroll: false,
    })
    // Only on the parameters: `defaults` is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsNew, wantsTask, tasks])
  return null
}

// Sets the count on the installed app's icon.
function AppBadge() {
  useAppBadge()
  return null
}
