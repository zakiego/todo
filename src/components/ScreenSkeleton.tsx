import { useLocation } from '@tanstack/react-router'
import { Skeleton } from '@/components/ui/skeleton'
import { BOTTOM_NAV, PRIMARY_NAV } from '@/lib/nav'

// Titles the URL alone gives away, so the header renders for real while the list
// under it loads. A project's name needs its data, so that one gets a bar.
const TITLES: Record<string, string> = {
  ...Object.fromEntries([...PRIMARY_NAV, ...BOTTOM_NAV].map((n) => [n.to, n.label])),
  '/settings': 'Settings',
  '/focus/history': 'History',
  '/timer/history': 'History',
}

// Shaped like TaskRow: checkbox, title, sometimes a meta line. Fixed widths keep
// the server and client renders identical.
const ROWS = [
  { title: '72%', meta: '28%' },
  { title: '54%' },
  { title: '83%', meta: '20%' },
  { title: '61%' },
  { title: '46%', meta: '24%' },
  { title: '68%' },
]

// Stand-in for a screen while the app's data loads: a ScreenHeader-sized header
// over one section of placeholder task rows. Bars that stand in for a line of
// text sit in a box one line tall (h-[1lh] at that text's size), so the real
// title and the first rows land exactly where the placeholders were.
export function ScreenSkeleton() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const title = TITLES[pathname]
  return (
    <div>
      <div className="mb-6">
        <div className="flex h-[1lh] items-center text-[13px]">
          <Skeleton className="h-3 w-32" />
        </div>
        {title ? (
          <h1 className="mt-0.5 truncate text-[26px] font-extrabold leading-tight tracking-tight md:text-3xl">
            {title}
          </h1>
        ) : (
          <div className="mt-0.5 flex h-[1lh] items-center text-[26px] leading-tight md:text-3xl">
            <Skeleton className="h-7 w-44 md:h-8" />
          </div>
        )}
      </div>
      <p className="sr-only">Loading your tasks…</p>
      <div aria-hidden>
        <div className="px-1 pb-1.5">
          <div className="flex h-[1lh] items-center text-[13px]">
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
        <div className="flex flex-col divide-y divide-dashed divide-border">
          {ROWS.map((row, i) => (
            <div key={i} className="flex items-start gap-3 py-2.5 pl-1 pr-2">
              <div className="flex h-[1lh] shrink-0 items-center text-[15px] leading-snug">
                <Skeleton className="size-[22px] shrink-0 rounded-full" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex h-[1lh] items-center text-[15px] leading-snug">
                  <Skeleton className="h-3.5" style={{ width: row.title }} />
                </div>
                {row.meta && <Skeleton className="mt-2 h-3" style={{ width: row.meta }} />}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
