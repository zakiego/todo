import { useMemo } from 'react'
import type { CSSProperties } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Archive,
  CheckCheck,
  ChevronRight,
  FolderOpen,
  Hash,
  Hourglass,
  Inbox,
  Layers,
  Network,
  NotebookPen,
  Plus,
  Timer,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { FOCUS_TONE } from '@/components/FocusRing'
import {
  useArchivedCount,
  useFocusSessions,
  useMindmaps,
  useNotebooks,
  useOpenTaskCounts,
  useProjectTree,
  useTags,
  useTasks,
} from '@/hooks/queries'
import { useTimer } from '@/hooks/useTimer'
import { useNow } from '@/lib/clock'
import { focusedSecondsAt, formatClock, formatDuration, isLive, liveClock, startOfDay } from '@/lib/focus'
import { timerLeftAt } from '@/lib/timer'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { ProjectDot } from '@/components/pills'
import { ProjectContextMenu } from '@/components/ProjectContextMenu'
import { useProjectDialogs } from '@/components/ProjectDialogs'
import { Button } from '@/components/ui/button'
import { projectIndent } from '@/lib/constants'
import { mindmapName } from '@/lib/mindmap-tree'
import { notebookName } from '@/lib/notebook'
import { cn, formatCount } from '@/lib/utils'

// Everything the mobile tab bar has no room for: the Inbox, All tasks and
// Completed lists, the Focus timer and the tags, plus every project,
// sub-projects indented under their parent. On desktop the sidebar already
// lists them.
export function Browse() {
  const tree = useProjectTree()
  const { tasks } = useTasks()
  const openByProject = useOpenTaskCounts()
  const dialogs = useProjectDialogs()
  const archived = useArchivedCount()
  // Counted from the live task list the same way /all and /completed count, so a
  // tile always matches the page it opens. Rows share the sidebar's counts.
  const counts = useMemo(() => {
    let open = 0
    let inbox = 0
    let done = 0
    for (const t of tasks) {
      if (!t.completed) {
        open++
        if (t.projectId === null) inbox++
      } else if (t.status !== 'cancelled') done++
    }
    return { open, inbox, done }
  }, [tasks])

  return (
    <div>
      <ScreenHeader
        subtitle={`${formatCount(tree.rows.length)} ${tree.rows.length === 1 ? 'project' : 'projects'}`}
        title="Browse"
        action={
          // The after: overlay grows the 36px button to a 44px touch target.
          <Button
            variant="outline"
            className="relative gap-2 after:absolute after:-inset-1"
            onClick={() => dialogs.create()}
          >
            <Plus className="size-4" />
            New project
          </Button>
        }
      />

      <div className="grid grid-cols-3 gap-3">
        <ListTile to="/inbox" label="Inbox" count={counts.inbox} icon={Inbox} tone="bg-prio-low text-white" />
        <ListTile to="/all" label="All tasks" count={counts.open} icon={Layers} tone="bg-brand text-brand-foreground" />
        <ListTile
          to="/completed"
          label="Completed"
          count={counts.done}
          icon={CheckCheck}
          tone="bg-foreground text-background"
        />
      </div>

      <NotebookCard />
      <MindmapCard />
      <FocusCard />
      <TimerCard />
      <TagsCard />

      <section className="mt-8">
        <SectionHeader label="Projects" />
        {tree.rows.length > 0 ? (
          <ul className="divide-y divide-dashed divide-border overflow-hidden rounded-2xl border border-border bg-card px-4">
            {tree.rows.map(({ project: p, depth }) => {
              const open = openByProject.get(p.id) ?? 0
              return (
                <li key={p.id}>
                  <ProjectContextMenu project={p}>
                    <Link
                      to="/projects/$projectId"
                      params={{ projectId: p.id }}
                      preload="viewport"
                      className="-mx-4 flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent data-open:bg-accent/60"
                      style={{ paddingLeft: 16 + projectIndent(depth, 20) }}
                    >
                      <ProjectDot color={p.color} className="size-2.5" />
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{p.name}</span>
                      {open > 0 && (
                        <span className="num text-[13px] text-muted-foreground">
                          {formatCount(open)}
                          <span className="sr-only"> open</span>
                        </span>
                      )}
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
                    </Link>
                  </ProjectContextMenu>
                </li>
              )
            })}
          </ul>
        ) : (
          <EmptyState
            icon={FolderOpen}
            title="No projects yet"
            description="Group related tasks, like Work or Home, into a project."
            action={
              <Button variant="outline" onClick={() => dialogs.create()}>
                New project
              </Button>
            }
          />
        )}
        {archived > 0 && (
          <Link
            to="/archived"
            preload="viewport"
            className="mt-3 flex min-h-12 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 hover:bg-accent/60 active:bg-accent"
          >
            <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">Archived</span>
            <span className="num text-[13px] text-muted-foreground">{formatCount(archived)}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
          </Link>
        )}
      </section>
    </div>
  )
}

// The Focus timer, a tap away: the live session's time, or how long today has
// added up to.
function FocusCard() {
  const { sessions } = useFocusSessions()
  const live = sessions.find(isLive) ?? null
  const now = useNow(live?.status === 'running')
  const today = sessions.filter((s) => s.kind === 'focus' && s.startedAt >= startOfDay(Date.now()))
  const focused = today.reduce((sum, s) => sum + focusedSecondsAt(s, now), 0)
  const meta = live
    ? live.label || (live.kind === 'break' ? 'On a break' : 'Focus session')
    : focused
      ? `${formatDuration(focused)} today`
      : 'Start a session'
  return (
    <Link
      to="/focus"
      preload="viewport"
      style={{ '--focus-tone': FOCUS_TONE[live?.kind ?? 'focus'] } as CSSProperties}
      className="mt-3 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 hover:bg-accent/60 active:bg-accent sm:p-4"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-(--focus-tone) text-background">
        <Timer className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">Focus</span>
        <span className="block truncate text-[13px] text-muted-foreground">{meta}</span>
      </span>
      {live && (
        <span className="num text-[15px] font-semibold">
          {liveClock(live, now)}
        </span>
      )}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
    </Link>
  )
}

// The countdown Timer, a tap away, with what's left on it.
function TimerCard() {
  const timer = useTimer()
  const live = timer && timer.status !== 'done' ? timer : null
  const now = useNow(live?.status === 'running')
  const meta =
    timer?.status === 'done'
      ? "Time's up"
      : timer?.status === 'paused'
        ? 'Paused'
        : timer?.label || (timer ? 'Running' : 'Set a countdown')
  return (
    <Link
      to="/timer"
      preload="viewport"
      style={{ '--focus-tone': FOCUS_TONE.focus } as CSSProperties}
      className="mt-3 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 hover:bg-accent/60 active:bg-accent sm:p-4"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-(--focus-tone) text-background">
        <Hourglass className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">Timer</span>
        <span className="block truncate text-[13px] text-muted-foreground">{meta}</span>
      </span>
      {live && <span className="num text-[15px] font-semibold">{formatClock(timerLeftAt(live, now))}</span>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
    </Link>
  )
}

// The notebooks, a tap away, naming the last one written in.
function NotebookCard() {
  const notebooks = useNotebooks().data
  const meta = !notebooks
    ? ''
    : notebooks.length
      ? `${formatCount(notebooks.length)} ${notebooks.length === 1 ? 'notebook' : 'notebooks'} · ${notebookName(notebooks[0].title)}`
      : 'Write anything'
  return (
    <Link
      to="/notebook"
      preload="viewport"
      className="mt-3 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 hover:bg-accent/60 active:bg-accent sm:p-4"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
        <NotebookPen className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">Notebook</span>
        {/* meta is empty while the list loads: min-h holds its line so the cards below stay put */}
        <span className="block min-h-[1lh] truncate text-[13px] text-muted-foreground">{meta}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
    </Link>
  )
}

// The mindmaps, a tap away, naming the last one changed.
function MindmapCard() {
  const maps = useMindmaps().data
  const meta = !maps
    ? ''
    : maps.length
      ? `${formatCount(maps.length)} ${maps.length === 1 ? 'map' : 'maps'} · ${mindmapName(maps[0].title)}`
      : 'Map out an idea'
  return (
    <Link
      to="/mindmap"
      preload="viewport"
      className="mt-3 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 hover:bg-accent/60 active:bg-accent sm:p-4"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
        <Network className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">Mindmaps</span>
        <span className="block min-h-[1lh] truncate text-[13px] text-muted-foreground">{meta}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
    </Link>
  )
}

// The tag list, a tap away, with a peek at what's in it.
function TagsCard() {
  const tags = useTags()
  const meta = tags.length ? tags.map((t) => `#${t.name}`).join(' ') : 'Tag tasks across projects'
  return (
    <Link
      to="/tags"
      preload="viewport"
      className="mt-3 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 hover:bg-accent/60 active:bg-accent sm:p-4"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-dot-tomorrow text-white">
        <Hash className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">Tags</span>
        <span className="block truncate text-[13px] text-muted-foreground">{meta}</span>
      </span>
      {tags.length > 0 && <span className="num text-[15px] font-semibold">{formatCount(tags.length)}</span>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
    </Link>
  )
}

// A two-row tile: icon and count on top, label below. The label comes before
// the count in the DOM so a screen reader says "All tasks 12".
function ListTile({
  to,
  label,
  count,
  icon: Icon,
  tone,
}: {
  to: '/inbox' | '/all' | '/completed'
  label: string
  count: number
  icon: LucideIcon
  tone: string
}) {
  return (
    <Link
      to={to}
      preload="viewport"
      // Three tiles share a 375px row, so they tighten up on a phone.
      className="grid grid-cols-[auto_1fr] items-center gap-y-3 rounded-2xl border border-border bg-card p-3 hover:bg-accent/60 active:bg-accent sm:p-4"
    >
      <span className={cn('col-start-1 row-start-1 flex size-8 items-center justify-center rounded-full', tone)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="col-span-2 row-start-2 truncate text-[13px] font-semibold text-muted-foreground sm:text-sm">
        {label}
      </span>
      <span className="num col-start-2 row-start-1 min-w-0 truncate text-right text-xl font-bold sm:text-2xl">
        {formatCount(count)}
      </span>
    </Link>
  )
}
