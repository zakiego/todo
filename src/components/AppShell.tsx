import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Link, useCanGoBack, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { BottomSheet, SheetHeading, SheetRow, SheetSection } from './BottomSheet'
import { ChatDock, ChatNavButton, ChatTopbarButton, toggleChat } from './ChatDock'
import { FocusNavTime, FocusPill } from './FocusPill'
import { TimerNavTime, TimerPill } from './TimerPill'
import { ProjectContextMenu } from './ProjectContextMenu'
import { SearchSheet } from './SearchSheet'
import { SelectionBar } from './SelectionBar'
import { useProjectDialogs } from './ProjectDialogs'
import { SyncIndicator } from './SyncIndicator'
import { ThemeToggle } from './ThemeToggle'
import { useTaskEditor } from './TaskEditorProvider'
import { useArchivedCount, useOpenTaskCounts, useProjectTree, useSessionUser } from '@/hooks/queries'
import { useCollapsedGroups } from '@/hooks/useCollapsedGroups'
import { useScreenContext } from '@/hooks/useScreenContext'
import { useEdgeSwipeBack } from '@/hooks/useEdgeSwipeBack'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useScrollEdges } from '@/hooks/useScrollEdges'
import { useSelection } from '@/hooks/useSelection'
import { useSignOut } from '@/hooks/useSignOut'
import { useSimpleInterface } from '@/hooks/useSimpleInterface'
import { useSidebarCollapsed } from '@/hooks/useSidebarCollapsed'
import { clearSelection } from '@/lib/selection'
import { toggleSidebar } from '@/lib/sidebar'
import { BOTTOM_NAV, PRIMARY_NAV, bottomTabFor, isTimerScreen, isWideScreen, parentTabFor } from '@/lib/nav'
import type { NavItem } from '@/lib/nav'
import { projectColor, projectIndent } from '@/lib/constants'
import { visibleRows } from '@/lib/project-tree'
import { getScreenTitle, subscribeScreenTitle } from '@/lib/screen-title'
import { avatarInitial, cn, formatCount, scrollBehavior } from '@/lib/utils'

// `loading` is the same frame before the task and project collections are ready
// (the `_app` pending UI, which the server renders too). Only the project list
// and the mobile + button's project lookup need the collections, so the list
// becomes placeholder rows and + skips the lookup. The New task buttons stay put
// but do nothing yet: outside TaskEditorProvider, `open` is the context's no-op
// default.
export function AppShell({ children, loading = false }: { children: React.ReactNode; loading?: boolean }) {
  const [searching, setSearching] = useState(false)
  const surface = useRef<HTMLDivElement>(null)
  const router = useRouter()
  const pathname = useLocation({ select: (l) => l.pathname })
  // The timer has the desktop to itself: nothing beside it to look at, and one
  // quiet way back. The phone keeps its bars, which are how you get anywhere.
  const bare = isTimerScreen(pathname)
  const wide = isWideScreen(pathname)
  const canGoBack = useCanGoBack() && parentTabFor(pathname) !== null
  // A phone never shows the sidebar, so it doesn't render one and re-render its
  // counts on every write. The loading frame is also the server's render, which
  // can't know the screen, so it's there and CSS hides it.
  const desktop = useIsDesktop()
  // The Simple interface is one screen: the top bar (the name and the account)
  // over the to-do list, on a phone and a computer alike, with no sidebar, tab
  // bar, search or assistant. CSS swaps the chrome on the first frame (the
  // `simple:` classes below), before this can know.
  const simple = useSimpleInterface()
  // A home-screen app has no browser chrome and no back gesture of its own.
  useEdgeSwipeBack({
    surface,
    canGoBack,
    onBack: useCallback(() => router.history.back(), [router]),
  })
  // ⌘K / Ctrl-K from anywhere, the shortcut everyone already tries. ⌘J opens
  // and closes the assistant, though not over the Focus timer, which keeps the
  // screen to itself (and the notebook takes it first to ask about a selection). ⌘B folds the desktop sidebar, but not while typing, where
  // it's bold (the notebook and the scratchpad take it first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      const key = e.key.toLowerCase()
      if (simple) return
      if (key === 'k') {
        e.preventDefault()
        setSearching(true)
      } else if (key === 'j' && !e.shiftKey && !e.altKey && !e.defaultPrevented && !loading && !bare) {
        e.preventDefault()
        toggleChat()
      } else if (key === 'b' && !e.shiftKey && !e.altKey && !e.repeat && !e.defaultPrevented && desktop && !bare && !isTyping(e.target)) {
        e.preventDefault()
        foldAtOnce()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [loading, bare, simple, desktop])
  return (
    // One provider, so moving between header icons opens the next tooltip at once.
    <TooltipProvider delayDuration={400}>
      {/* data-app-shell: a full-screen overlay makes it inert while it's up. */}
      <div data-app-shell className="min-h-dvh bg-background">
        {bare ? <BackOut /> : (loading || (desktop && !simple)) && <Sidebar loading={loading} onSearch={() => setSearching(true)} />}
        <Topbar loading={loading} onSearch={loading ? undefined : () => setSearching(true)} />
        {/* The three named pieces of a screen change: the surface slides, the
            bars stay put (see app.css). */}
        {/* On desktop the scratchpad docks on the right and sets
            --scratchpad-w while it's open. The timer then centres in the room
            left of it, with a 4rem gutter (only while it's open: min() of an
            unset width is 0) that keeps the title clear of the Back link. The
            assistant docks there on the other screens and sets --chat-w, which
            the page makes room for from 1024px. */}
        <div
          ref={surface}
          className={cn(
            '[view-transition-name:screen]',
            bare
              ? 'md:pl-[min(var(--scratchpad-w,0px),4rem)] md:pr-[var(--scratchpad-w,0px)]'
              : 'transition-[padding-left] duration-250 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none [:root[data-sidebar-instant]_&]:transition-none md:pl-64 md:simple:pl-0 lg:pr-[var(--chat-w,0px)] rail:pl-16',
          )}
        >
          <main className={cn('mx-auto w-full px-safe pb-[calc(7rem+env(safe-area-inset-bottom,0px))] pt-2 md:px-8 md:pb-16 md:pt-10 simple:pb-[calc(2rem+env(safe-area-inset-bottom,0px))] md:simple:pt-6', wide ? 'max-w-2xl md:max-w-none' : 'max-w-2xl')}>
            {children}
          </main>
        </div>
        {loading ? <BottomNav loading /> : !simple && <BottomBar />}
        {!loading && !simple && <SearchSheet open={searching} onOpenChange={setSearching} />}
        {!loading && !bare && !simple && <ChatDock />}
      </div>
    </TooltipProvider>
  )
}

// Desktop's way off a screen that has no sidebar: back where you came from, or
// Today when there's nowhere to go back to.
function BackOut() {
  const router = useRouter()
  const canGoBack = useCanGoBack()
  return (
    <Link
      to="/"
      onClick={(e) => {
        if (!canGoBack || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        router.history.back()
      }}
      className="fixed left-5 top-5 z-30 hidden items-center gap-0.5 rounded-lg py-1.5 pe-2.5 ps-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground md:inline-flex"
    >
      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
      Back
    </Link>
  )
}

export function Brand() {
  return (
    <Link to="/" className="flex items-center gap-2.5">
      <span className="size-3.5 rounded-full bg-brand" />
      <span className="text-lg font-bold tracking-tight">Todo</span>
    </Link>
  )
}

// Rows are 36px on a touch screen and 32px under a mouse, so the nav and a
// good run of projects both fit a laptop-height window. Folded to the rail,
// a row is its icon, which stays exactly where it was.
const navBase =
  'relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground pointer-fine:py-1.5 rail:justify-center rail:gap-0 rail:px-0'
const navActive = 'bg-sidebar-accent text-foreground'

// Shows a row's name beside it while the sidebar is folded to its icons, where
// the name itself is gone. Open, the name is right there.
function RailTip({ label, children }: { label: ReactNode; children: ReactElement }) {
  const collapsed = useSidebarCollapsed()
  if (!collapsed) return children
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

// The brand row and New task stay put, and so does the account at the bottom.
// Everything between them, the lists and every project, scrolls as one column,
// so a short window still reaches its projects. An edge fades only while
// there's something past it (see .sidebar-scroll in app.css).
//
// ⌘B or the button by the account folds it to a 64px rail of icons (`rail:`
// in app.css). Only the width moves: the inside is laid out at its final width
// at once, and the aside clips it while it widens, so nothing reflows on the way.
// The button animates it; ⌘B doesn't (foldAtOnce). It moves on a strong
// ease-in-out over 250ms, since it stays on screen the whole way rather than
// arriving or leaving, and the page and the selection bar move with it.
function Sidebar({ loading, onSearch }: { loading: boolean; onSearch: () => void }) {
  const scroller = useRef<HTMLDivElement>(null)
  const edges = useScrollEdges(scroller)
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-250 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none [:root[data-sidebar-instant]_&]:transition-none md:flex md:simple:hidden rail:w-16">
      <div className="flex w-64 shrink-0 flex-col py-4 rail:w-16">
        <div className="px-3">
          <div className="flex items-center justify-between ps-2 rail:flex-col rail:gap-1 rail:ps-0">
            <div className="rail:hidden">
              <Brand />
            </div>
            <Link to="/" aria-label="Todo" className="hidden size-10 items-center justify-center rail:flex">
              <span className="size-3.5 rounded-full bg-brand" />
            </Link>
            <div className="flex items-center rail:flex-col rail:gap-1">
              {/* Folded, it sits on the brand dot's corner rather than pushing the rail down. */}
              <SyncIndicator className="me-1 rail:absolute rail:right-2 rail:top-3 rail:me-0" />
              <SidebarIconButton label="Search" shortcut="⌘K" keys="Meta+K" onClick={onSearch}>
                <Search className="size-4" />
              </SidebarIconButton>
              {/* Holds the Assistant's place while loading, so Search doesn't
                  jump left under the cursor when it arrives. */}
              {loading ? <span className="size-9" aria-hidden /> : <ChatNavButton />}
              {/* Settings has it too, so the rail leaves it out. */}
              <Tooltip>
                <TooltipTrigger render={<ThemeToggle className="rail:hidden" />} />
                <TooltipContent side="bottom">Light or dark</TooltipContent>
              </Tooltip>
            </div>
          </div>
          {loading ? <NewTaskButton /> : <ScreenAwareNewTaskButton />}
        </div>
        <div
          ref={scroller}
          data-fade-top={edges.top || undefined}
          data-fade-bottom={edges.bottom || undefined}
          // scroll-py keeps a row reached by Tab clear of the edge fades, and the
          // inner py-1 keeps Today's focus ring inside the scroller's clip. The
          // rail hides its scrollbar: with scrollbars always shown it took 11 of
          // the rail's 64px and pushed the icons off centre, and the edge fades
          // already say there's more.
          className="sidebar-scroll mt-2 min-h-0 flex-1 scroll-py-6 overflow-y-auto overscroll-contain px-3 rail:[scrollbar-width:none] rail:[&::-webkit-scrollbar]:hidden"
        >
          <div className="py-1">
            <nav className="flex flex-col gap-0.5">
              {PRIMARY_NAV.map((item) => (
                <RailTip key={item.to} label={item.label}>
                  <Link
                    to={item.to}
                    preload="viewport"
                    activeOptions={{ exact: item.to === '/' }}
                    className={navBase}
                    activeProps={{ className: cn(navBase, navActive) }}
                  >
                    <item.icon className="size-4" />
                    <span className="rail:sr-only">{item.label}</span>
                    {item.to === '/focus' && !loading && <FocusNavTime />}
                    {item.to === '/timer' && !loading && <TimerNavTime />}
                  </Link>
                </RailTip>
              ))}
            </nav>
            {loading ? <ProjectsNavSkeleton /> : <ProjectsNav />}
          </div>
        </div>
        <div className="flex items-center gap-1 px-3 pt-2 rail:flex-col-reverse">
          <AccountMenu />
          <SidebarToggle />
        </div>
      </div>
    </aside>
  )
}

function SidebarToggle() {
  const collapsed = useSidebarCollapsed()
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar'
  return (
    <SidebarIconButton label={label} shortcut="⌘B" keys="Meta+B" side={collapsed ? 'right' : 'top'} onClick={toggleSidebar}>
      {/* Both icons, so the first frame (before this can read the state) shows the right one. */}
      <PanelLeftClose className="size-4 rail:hidden" />
      <PanelLeftOpen className="hidden size-4 rail:block" />
    </SidebarIconButton>
  )
}

// A header icon whose name and shortcut show on hover. The shortcut is the
// point on desktop; the button just makes it discoverable. Folded to the rail,
// the tip opens to the right, clear of the icon below.
function SidebarIconButton({
  label,
  shortcut,
  keys,
  onClick,
  side,
  className,
  children,
}: {
  label: string
  shortcut: string
  /** The shortcut for assistive tech, in aria-keyshortcuts form. */
  keys: string
  onClick: () => void
  side?: 'top' | 'right' | 'bottom'
  className?: string
  children: ReactNode
}) {
  const collapsed = useSidebarCollapsed()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-keyshortcuts={keys}
            onClick={onClick}
            className={cn('text-muted-foreground', className)}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side ?? (collapsed ? 'right' : 'bottom')}>
        {label} <Kbd className="ms-1">{shortcut}</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

function NewTaskButton({ onClick }: { onClick?: () => void }) {
  return (
    <RailTip label="New task">
      <Button className="mt-4 w-full justify-start gap-2 rail:justify-center rail:gap-0 rail:px-0" onClick={onClick}>
        <Plus className="size-4" />
        <span className="rail:sr-only">New task</span>
      </Button>
    </RailTip>
  )
}

// ⌘B folds or opens the sidebar in the keypress's own frame. A shortcut is
// pressed far more often than the button, and motion only makes it feel slow.
// The attribute holds the sidebar's transitions (and the page's and the
// selection bar's, which follow it) off until that frame has been drawn.
// Only the latest press lifts it, so a second press inside those frames stays
// instant too.
let foldPress = 0
function foldAtOnce() {
  const root = document.documentElement
  const press = ++foldPress
  root.setAttribute('data-sidebar-instant', '')
  toggleSidebar()
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (press === foldPress) root.removeAttribute('data-sidebar-instant')
    }),
  )
}

// Whether a key press is someone typing, where ⌘B means bold.
function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null)
}

function ScreenAwareNewTaskButton() {
  const { open } = useTaskEditor()
  const { defaults } = useScreenContext()
  return <NewTaskButton onClick={() => open({ defaults })} />
}

function ProjectsNav() {
  const tree = useProjectTree()
  const openCounts = useOpenTaskCounts()
  const dialogs = useProjectDialogs()
  const archived = useArchivedCount()
  // A project with sub-projects can fold them away. What's folded is remembered
  // in this browser.
  const { collapsed, toggle } = useCollapsedGroups('sidebar', 'projects')
  const rows = useMemo(() => visibleRows(tree, collapsed), [tree, collapsed])
  return (
    // Folded to the rail, each project is its colour dot, named on hover, and
    // a rule stands in for the heading.
    <div className="mt-5 rail:mt-3">
      <div className="hidden px-2 pb-3 rail:block">
        <div className="h-px bg-sidebar-border" />
      </div>
      <div className="flex items-center justify-between px-3 pb-1 rail:hidden">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Projects</span>
        <button
          onClick={() => dialogs.create()}
          // The after: plate grows the 16px icon to a 28px target.
          className="relative text-muted-foreground transition-[color,scale] duration-150 ease-out-quint after:absolute after:-inset-1.5 hover:text-foreground active:scale-90"
          aria-label="New project"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <div className="flex flex-col gap-0.5">
        {rows.map(({ project: p, depth, hasChildren }) => {
          const open = openCounts.get(p.id) ?? 0
          const indent = projectIndent(depth, 16)
          const expanded = !collapsed.has(p.id)
          return (
            // The chevron sits over the link rather than inside it, since a
            // button can't nest in a link. `row-hover:` keeps the row lit while
            // the pointer is on the chevron. It takes the colour dot's place
            // rather than a gutter of its own, so every project lines up with
            // the nav icons above whether or not anything here folds.
            // The rail's tip goes on the row, since the context menu's trigger
            // has to be the link itself.
            <RailTip key={p.id} label={p.name}>
              <div className="project-row relative">
                <ProjectContextMenu project={p}>
                  <Link
                    to="/projects/$projectId"
                    params={{ projectId: p.id }}
                    preload="viewport"
                    className={cn(
                      navBase,
                      'pl-(--indent) row-hover:bg-sidebar-accent row-hover:text-foreground data-open:bg-sidebar-accent',
                    )}
                    activeProps={{ className: cn(navBase, navActive) }}
                    // A variable, not padding-left, so the rail can drop the indent.
                    style={{ '--indent': `${12 + indent}px` } as React.CSSProperties}
                  >
                    <span
                      className={cn(
                        // The rail has no chevron, so its dot always shows.
                        'size-2.5 shrink-0 rounded-full transition-opacity rail:opacity-100!',
                        // Out of the way for the chevron: on hover, and for as
                        // long as the group is folded, so a fold reads at a glance. A
                        // touch screen can't hover, so its chevron always shows.
                        hasChildren && (expanded ? 'row-hover:opacity-0 pointer-coarse:opacity-0' : 'opacity-0'),
                      )}
                      style={{ backgroundColor: projectColor(p.color).dot }}
                    />
                    <span className="flex-1 truncate rail:sr-only">{p.name}</span>
                    {open > 0 && <span className="num text-xs text-muted-foreground rail:hidden">{formatCount(open)}</span>}
                  </Link>
                </ProjectContextMenu>
                {hasChildren && (
                  <button
                    type="button"
                    onClick={() => toggle(p.id)}
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} ${p.name}`}
                    aria-expanded={expanded}
                    className={cn(
                      'absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-opacity hover:text-foreground active:bg-accent rail:hidden',
                      expanded && 'pointer-fine:opacity-0 pointer-fine:row-hover:opacity-100 pointer-fine:focus-visible:opacity-100',
                    )}
                    // Centred on the 10px dot it covers.
                    style={{ left: 7 + indent }}
                  >
                    <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} />
                  </button>
                )}
              </div>
            </RailTip>
          )
        })}
        {tree.rows.length === 0 && (
          <RailTip label="Add a project">
            <button onClick={() => dialogs.create()} className={cn(navBase, 'text-muted-foreground/70')}>
              <Plus className="size-4" />
              <span className="rail:sr-only">Add a project</span>
            </button>
          </RailTip>
        )}
        {archived > 0 && (
          <RailTip label="Archived">
            <Link
              to="/archived"
              preload="viewport"
              className={cn(navBase, 'text-muted-foreground')}
              activeProps={{ className: cn(navBase, navActive) }}
            >
              <Archive className="size-4" />
              <span className="flex-1 truncate rail:sr-only">Archived</span>
              <span className="num text-xs text-muted-foreground rail:hidden">{formatCount(archived)}</span>
            </Link>
          </RailTip>
        )}
      </div>
    </div>
  )
}

// ProjectsNav's placeholder, row for row the same height.
function ProjectsNavSkeleton() {
  return (
    <div className="mt-5 rail:hidden" aria-hidden>
      <div className="flex items-center justify-between px-3 pb-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Projects</span>
      </div>
      <div className="flex flex-col gap-0.5">
        {['w-24', 'w-32', 'w-20'].map((w) => (
          <div key={w} className="flex h-9 items-center gap-3 px-3 pointer-fine:h-8">
            <Skeleton className="size-2.5 rounded-full" />
            <Skeleton className={cn('h-3', w)} />
          </div>
        ))}
      </div>
    </div>
  )
}

// The account avatar. A solid `bg-foreground` disc turned into the brightest
// thing on a dark screen, so it's an outlined chip that sits at the same weight
// as the icon buttons beside it.
const avatarClass =
  'flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-[13px] font-semibold text-foreground'

// Folded to the rail, it's the avatar alone, and its menu opens to the right.
function AccountMenu() {
  const user = useSessionUser()
  const name = user?.name ?? 'Account'
  const email = user?.email ?? ''
  const initial = avatarInitial(name, email)
  const collapsed = useSidebarCollapsed()
  return (
    <DropdownMenu>
      <RailTip label={name}>
        <DropdownMenuTrigger
          render={
            <button className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-sidebar-accent rail:size-10 rail:flex-none rail:justify-center rail:p-0" />
          }
        >
          <span className={avatarClass}>{initial}</span>
          <span className="min-w-0 flex-1 rail:sr-only">
            <span className="block truncate text-sm font-medium">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{email}</span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground rail:hidden" />
        </DropdownMenuTrigger>
      </RailTip>
      <AccountMenuContent email={email} side={collapsed ? 'right' : undefined} />
    </DropdownMenu>
  )
}

function AccountMenuContent({ email, side }: { email: string; side?: 'right' }) {
  return (
    <DropdownMenuContent side={side} align="end" className="w-56">
      <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{email}</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem render={<Link to="/settings" />}>
          <Settings className="size-4" />
          Settings
        </DropdownMenuItem>
        <SignOutItem />
      </DropdownMenuGroup>
    </DropdownMenuContent>
  )
}

// Mobile sticky top bar: brand (or an up link on a screen a tab opens) and the
// account, with the screen's name fading in once its big heading scrolls under
// it, an iOS large title, in other words. Its height is --topbar-h, which a
// list's sticky section headers sit below.
//
// No theme toggle: it spent a 44px target at the top of every screen on a
// setting you change twice a year, and Settings has it.
function Topbar({ loading, onSearch }: { loading: boolean; onSearch?: () => void }) {
  const pathname = useLocation({ select: (l) => l.pathname })
  const parent = parentTabFor(pathname)
  const simple = useSimpleInterface()
  const { title, collapsed } = useSyncExternalStore(subscribeScreenTitle, getScreenTitle, getScreenTitle)
  return (
    // pt: in a home-screen app the status bar is translucent and the page runs
    // underneath it, so the bar's content starts below the notch.
    <header
      data-topbar
      // The Simple interface keeps it on a computer too, lined up with the list.
      className="group/topbar sticky top-0 z-20 flex h-(--topbar-h) items-center justify-between border-b border-border bg-background/85 px-safe pt-[env(safe-area-inset-top)] backdrop-blur [view-transition-name:topbar] md:hidden md:simple:flex md:simple:px-[max(2rem,calc((100%-42rem)/2+2rem))]"
    >
      {/* Both sides grow from zero alike, so a short title sits in the middle,
          and a long one gives way before it can run under the back link or the
          buttons: it takes what they leave and truncates. */}
      <div className="flex min-w-max flex-1 basis-0">{parent ? <UpLink tab={parent} /> : <Brand />}</div>
      <p
        aria-hidden
        className={cn(
          // With a timer's pill beside a session's there's no room left for it.
          'pointer-events-none min-w-0 px-2 text-center text-[15px] font-semibold transition-opacity duration-200 group-has-[[data-focus-pill]+[data-focus-pill]]/topbar:hidden',
          collapsed ? 'opacity-100' : 'opacity-0',
        )}
      >
        <span className="block truncate">{title}</span>
      </p>
      <div className="relative flex flex-1 basis-0 items-center justify-end gap-1">
        <SyncIndicator className="mr-1.5" />
        {/* Simple keeps the name and the account, nothing else. */}
        {!loading && !simple && <FocusPill />}
        {!loading && !simple && <TimerPill />}
        {!loading && !simple && !isTimerScreen(pathname) && <ChatTopbarButton />}
        <button
          onClick={onSearch}
          disabled={!onSearch}
          aria-label="Search tasks"
          className="relative flex size-8 items-center justify-center rounded-full text-muted-foreground after:absolute after:-inset-1.5 active:bg-accent simple:hidden"
        >
          <Search className="size-[18px]" />
        </button>
        <AccountMenu.Compact />
      </div>
    </header>
  )
}

// "‹ Browse" in place of the logo, like an iOS nav bar. The -my-1 keeps the 44px
// target from growing the bar.
function UpLink({ tab }: { tab: NavItem }) {
  const router = useRouter()
  const canGoBack = useCanGoBack()
  return (
    <Link
      to={tab.to}
      aria-label={`Back to ${tab.label}`}
      onClick={(e) => {
        if (!canGoBack || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        // On mobile these screens are only reachable from the tab, so the page
        // behind is the tab: going back keeps its scroll position.
        e.preventDefault()
        router.history.back()
      }}
      className="-my-1 -ms-2 flex h-11 items-center gap-0.5 rounded-lg pe-2 text-[15px] font-medium active:opacity-60"
    >
      <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden />
      {tab.label}
    </Link>
  )
}

// Compact avatar-only account menu for the top bar: a sheet, like every menu
// on a phone, and a dropdown on a computer, where the Simple interface shows
// this bar too.
AccountMenu.Compact = function CompactAccountMenu() {
  const user = useSessionUser()
  const name = user?.name ?? 'Account'
  const email = user?.email ?? ''
  const navigate = useNavigate()
  const { signOut, pending } = useSignOut()
  const [open, setOpen] = useState(false)
  const desktop = useIsDesktop()
  const trigger = cn(avatarClass, 'hover:bg-accent active:bg-accent')
  if (desktop)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger render={<button className={trigger} aria-label="Account" />}>
          {avatarInitial(name, email)}
        </DropdownMenuTrigger>
        <AccountMenuContent email={email} />
      </DropdownMenu>
    )
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={trigger}
        aria-label="Account"
      >
        {avatarInitial(name, email)}
      </button>
      <BottomSheet open={open} onOpenChange={setOpen} title="Account">
        <SheetHeading title={name} meta={<span className="min-w-0 [overflow-wrap:anywhere]">{email}</span>} />
        <SheetSection>
          <SheetRow
            icon={<Settings />}
            label="Settings"
            onSelect={() => {
              setOpen(false)
              void navigate({ to: '/settings' })
            }}
          />
          {/* Stays open with a spinner until sign-out finishes. */}
          <SheetRow
            icon={pending ? <Spinner /> : <LogOut />}
            label={pending ? 'Signing out…' : 'Sign out'}
            disabled={pending}
            onSelect={() => void signOut()}
          />
        </SheetSection>
      </BottomSheet>
    </>
  )
}

// Keeps its menu open with a spinner until sign-out finishes, instead of closing
// on tap and leaving the screen looking idle.
function SignOutItem() {
  const { signOut, pending } = useSignOut()
  return (
    <DropdownMenuItem
      onSelect={(e) => {
        e.preventDefault()
        void signOut()
      }}
    >
      {pending ? <Spinner /> : <LogOut className="size-4" />}
      {pending ? 'Signing out…' : 'Sign out'}
    </DropdownMenuItem>
  )
}

// The tab bar, or the selection toolbar in its place while tasks are picked.
// Leaving the screen ends selection: the rows it holds are gone from view.
function BottomBar() {
  const { active, ids } = useSelection()
  const pathname = useLocation({ select: (l) => l.pathname })
  useEffect(() => clearSelection, [pathname])
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
  return active ? <SelectionBar ids={ids} /> : <BottomNav loading={false} />
}

function BottomNav({ loading }: { loading: boolean }) {
  const pathname = useLocation({ select: (l) => l.pathname.replace(/\/+$/, '') || '/' })
  const currentTab = bottomTabFor(pathname)?.to
  const link = (item: NavItem) => (
    <BottomLink
      key={item.to}
      to={item.to}
      label={item.label}
      Icon={item.icon}
      current={item.to === currentTab}
      onOwnScreen={item.to === pathname}
    />
  )
  return (
    <nav
      data-tabbar
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/90 backdrop-blur [view-transition-name:tabbar] md:hidden simple:hidden"
    >
      <div className="mx-auto flex max-w-lg items-center justify-around px-2 pb-[calc(0.375rem+env(safe-area-inset-bottom))] pt-1.5">
        {BOTTOM_NAV.slice(0, 2).map(link)}
        {loading ? <AddButton /> : <ScreenAwareAddButton />}
        {BOTTOM_NAV.slice(2, 4).map(link)}
      </div>
    </nav>
  )
}

function AddButton({ onClick }: { onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-[scale] duration-150 ease-out-quint active:scale-95"
      aria-label="New task"
    >
      <Plus className="size-6" />
    </button>
  )
}

// + follows the screen, like the desktop New task button: Today adds a task due
// today, a calendar day that day, a project that project, anywhere else the
// Inbox.
function ScreenAwareAddButton() {
  const { open } = useTaskEditor()
  const { defaults } = useScreenContext()
  return <AddButton onClick={() => open({ defaults })} />
}

function BottomLink({
  to,
  label,
  Icon,
  current,
  onOwnScreen,
}: {
  to: string
  label: string
  Icon: (typeof BOTTOM_NAV)[number]['icon']
  current: boolean
  /** Already on this tab's own screen, where a tap scrolls to the top. */
  onOwnScreen: boolean
}) {
  // Preload on viewport (not intent) so each tab's route chunk is ready before
  // the first tap. The sidebar links do the same; viewport skips them on mobile,
  // where the sidebar is display: none.
  // Active styles key off aria-current: activeProps would only append classes,
  // leaving text-muted-foreground in place to win over text-foreground. The
  // router sets "page" on the tab's own screen; on the screens a tab opens
  // (Browse's lists and projects) it stays "true".
  return (
    <Link
      to={to}
      preload="viewport"
      activeOptions={{ exact: to === '/' }}
      aria-current={current ? 'true' : undefined}
      onClick={(e) => {
        // Tapping the tab you're already on scrolls back to the top, as it does
        // on iOS. From one of the screens a tab opens it still navigates.
        if (!onOwnScreen || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        window.scrollTo({ top: 0, behavior: scrollBehavior() })
      }}
      // The press dim is instant both ways: the screen swaps on the tap, so a
      // label still fading back would trail behind it.
      className="flex w-16 flex-col items-center gap-0.5 py-1 text-[10px] font-medium text-muted-foreground active:opacity-60 aria-[current]:font-semibold aria-[current]:text-foreground"
    >
      <Icon className="size-5" />
      {label}
    </Link>
  )
}
