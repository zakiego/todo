import type { LucideIcon } from 'lucide-react'
import {
  CalendarClock,
  CalendarDays,
  CheckCheck,
  Hash,
  Hourglass,
  Inbox,
  Layers,
  LayoutGrid,
  Network,
  NotebookPen,
  Sun,
  Timer,
} from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  /** Paths of the screens this tab opens. The tab stays lit on them. */
  childPaths?: string[]
}

// Primary navigation for the desktop sidebar.
export const PRIMARY_NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: Sun },
  { to: '/upcoming', label: 'Upcoming', icon: CalendarClock },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/notebook', label: 'Notebook', icon: NotebookPen },
  { to: '/mindmap', label: 'Mindmaps', icon: Network },
  { to: '/inbox', label: 'Inbox', icon: Inbox },
  { to: '/all', label: 'All tasks', icon: Layers },
  { to: '/tags', label: 'Tags', icon: Hash },
  { to: '/completed', label: 'Completed', icon: CheckCheck },
  { to: '/focus', label: 'Focus', icon: Timer },
  { to: '/timer', label: 'Timer', icon: Hourglass },
]

// The mobile bottom bar: four tabs around the center Add button. Browse stands
// in for the lists that don't fit, the Notebook, mindmaps, projects, tags, Focus
// and the Timer.
export const BOTTOM_NAV: NavItem[] = [
  ...PRIMARY_NAV.slice(0, 3),
  {
    to: '/browse',
    label: 'Browse',
    icon: LayoutGrid,
    childPaths: ['/notebook', '/mindmap', '/inbox', '/all', '/tags', '/completed', '/projects', '/archived', '/focus', '/timer'],
  },
]

// Focus and the Timer have the desktop to themselves, with no sidebar or
// assistant beside them.
export function isTimerScreen(pathname: string) {
  return /^\/(focus|timer)(\/|$)/.test(pathname)
}

// Whole-segment match: '/all' owns '/all' and '/all/…' but not '/allx'.
function isUnder(pathname: string, base: string) {
  if (base === '/') return pathname === '/'
  return pathname === base || pathname.startsWith(`${base}/`)
}

function trimTrailingSlash(pathname: string) {
  return pathname.replace(/\/+$/, '') || '/'
}

// The bottom tab to light up on a path: the tab itself, or the tab that opens
// that screen. Null on screens outside the bar, like Settings.
export function bottomTabFor(pathname: string): NavItem | null {
  const p = trimTrailingSlash(pathname)
  return BOTTOM_NAV.find((tab) => [tab.to, ...(tab.childPaths ?? [])].some((base) => isUnder(p, base))) ?? null
}

// Screens opened from another screen rather than from a tab: up goes to that
// screen. Focus's and the Timer's histories sit behind their own screens, and
// every tag's page behind the tag list, and every notebook and mindmap behind
// the list of them.
const OPENED_FROM: Record<string, string> = { '/focus/history': '/focus', '/timer/history': '/timer' }
const OPENED_UNDER: [prefix: string, from: string][] = [
  ['/tags/', '/tags'],
  ['/notebook/', '/notebook'],
  ['/mindmap/', '/mindmap'],
]

// A mindmap's canvas takes the page's whole width on desktop, not the column
// the lists read in.
export function isWideScreen(pathname: string) {
  return /^\/mindmap\/[^/]+/.test(pathname)
}

// Where this screen's up link goes: the screen it was opened from, or the tab
// that opens it. Null on a tab's own page and on screens outside the bar.
export function parentTabFor(pathname: string): NavItem | null {
  const p = trimTrailingSlash(pathname)
  const from = OPENED_FROM[p] ?? OPENED_UNDER.find(([prefix]) => p.startsWith(prefix))?.[1]
  if (from) return PRIMARY_NAV.find((item) => item.to === from) ?? null
  return BOTTOM_NAV.find((tab) => tab.childPaths?.some((base) => isUnder(p, base))) ?? null
}
