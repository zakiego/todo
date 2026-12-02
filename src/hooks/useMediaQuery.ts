import { useSyncExternalStore } from 'react'
import { DESKTOP_QUERY } from '@/lib/constants'

// One store per query, shared by every caller: a list of 50 task rows asks the
// same question 50 times, and a `subscribe` made fresh on each render would swap
// its listener every time one of them renders.
interface QueryStore {
  subscribe: (onChange: () => void) => () => void
  getSnapshot: () => boolean
}

const stores = new Map<string, QueryStore>()

function storeFor(query: string): QueryStore {
  let store = stores.get(query)
  if (!store) {
    const list = typeof window === 'undefined' ? null : window.matchMedia(query)
    store = {
      subscribe: (onChange) => {
        list?.addEventListener('change', onChange)
        return () => list?.removeEventListener('change', onChange)
      },
      getSnapshot: () => list?.matches ?? false,
    }
    stores.set(query, store)
  }
  return store
}

// Read on the first render, not in an effect: the phone and desktop branches of
// a menu or a picker are different components, so starting on the wrong one
// would mount it and then swap. Safe because everything that asks is inside the
// client-only `_app` subtree (ssr: false), which never renders on the server.
export function useMediaQuery(query: string): boolean {
  const { subscribe, getSnapshot } = storeFor(query)
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot)
}

const serverSnapshot = () => false

export const useIsDesktop = () => useMediaQuery(DESKTOP_QUERY)
