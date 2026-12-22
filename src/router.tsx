import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { MutationCache, QueryClient } from '@tanstack/react-query'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { toast } from 'sonner'
import { routeTree } from './routeTree.gen'
import { toPublicPath, toRouterPath } from '@/lib/app-paths'
import { isNetworkError } from '@/lib/errors'
import { unfoldSignedParams } from '@/lib/oauth-query'
import { screenTransitionTypes, supportsTransitionTypes } from '@/lib/view-transition'

export function getRouter() {
  const queryClient: QueryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false },
      // 'always', so a write still runs its mutationFn with the device offline.
      // The default pauses it, and with it the optimistic collection update it
      // applies, which made a tick in airplane mode do nothing at all. The
      // request itself waits for the network inside sendWhenOnline.
      mutations: { networkMode: 'always' },
    },
    // Writes are optimistic, so a failed one just rolls back, and on a bad
    // connection a tick would quietly un-tick itself. Say so, and when it was the
    // connection, offer to send it again. Call sites that show the error themselves (the editor, which
    // stays open on a failed save) opt out with `meta.inlineError`.
    mutationCache: new MutationCache({
      onError: (error, variables, _result, mutation) => {
        if (mutation.meta?.inlineError) return
        // Only a connection that failed can be helped by trying again as it is.
        // What the server turned down, it'll turn down again.
        if (!isNetworkError(error)) {
          toast.error("Couldn't save that change", { description: 'The server turned it down.' })
          return
        }
        toast.error("Couldn't save that change", {
          description: 'Check your connection, then try again.',
          action: {
            label: 'Retry',
            onClick: () => {
              queryClient.getMutationCache().build(queryClient, mutation.options).execute(variables).catch(() => {})
            },
          },
        })
      },
    }),
  })

  const router = createTanStackRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    // Phone screens slide in and out like an iOS stack. See
    // src/lib/view-transition.ts for which way, and app.css for the keyframes.
    defaultViewTransition: supportsTransitionTypes() ? { types: screenTransitionTypes } : false,
    // The app is served under /app and the landing page at /, while routes keep
    // their short paths (src/lib/app-paths.ts). Server routes match on the
    // rewritten path too. The output also keeps an OAuth sign-in's signed
    // query in Better Auth's format (src/lib/oauth-query.ts).
    rewrite: {
      input: ({ url }) => {
        url.pathname = toRouterPath(url.pathname)
        return url
      },
      output: ({ url }) => {
        url.pathname = toPublicPath(url.pathname)
        return unfoldSignedParams(url)
      },
    },
  })

  setupRouterSsrQueryIntegration({ router, queryClient })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
