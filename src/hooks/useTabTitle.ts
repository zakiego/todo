import { useEffect, useRef } from 'react'
import { useRouterState } from '@tanstack/react-router'

// The title the current route asks for in its head(), the deepest one winning,
// the way HeadContent picks it.
function usePageTitle(): string | undefined {
  return useRouterState({
    select: (s) => {
      for (let i = s.matches.length - 1; i >= 0; i--) {
        const title = s.matches[i]!.meta?.find((m) => m?.title)?.title
        if (title) return title
      }
      return undefined
    },
  })
}

// Puts a live countdown's title in the tab while there is one (keyed by
// `liveId`), and the page's own title back once it's over. The page's title is
// read when the countdown ends rather than when it started, so moving to
// another page in the meantime brings that page's title back. A page change
// also redraws the countdown's title over the one HeadContent just wrote.
export function useTabTitle(liveId: string | undefined, title: string | null) {
  const pageTitle = usePageTitle()
  const pageTitleRef = useRef(pageTitle)
  pageTitleRef.current = pageTitle
  useEffect(() => {
    if (!liveId) return
    const original = document.title
    return () => {
      document.title = pageTitleRef.current ?? original
    }
  }, [liveId])
  useEffect(() => {
    if (title) document.title = title
  }, [title, pageTitle])
}
