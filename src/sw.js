// Todo's service worker: the app opens from the icon with no network at all.
//
// Installing precaches the whole JS/CSS bundle and warms the app shell, so a
// launch serves `/app` and its chunks straight from Cache Storage and only then
// revalidates in the background. The task list itself comes from the
// localStorage snapshot the collections seed from, so the first frame needs no
// round trip either. Server functions and /api are never cached: stale task
// data would be worse than none, and the app already handles a failed write.
//
// The build id and the precache list are injected by the `todo-sw` plugin in
// vite.config.ts. The id is a hash of this build's asset list, so a deploy gets
// its own cache and every older one is dropped on activate.
const BUILD = '__BUILD__'
const PRECACHE = self.__PRECACHE__
const CACHE = `todo-${BUILD}`
// The app's shell, served for any app page the network can't reach.
const FALLBACK = '/app'

const isAsset = (url) =>
  url.pathname.startsWith('/assets/') ||
  /\.(?:woff2|png|svg|ico|webmanifest)$/.test(url.pathname)

// Cache an HTML response only when it is really the page that was asked for.
// A signed-out request for `/app` follows a redirect to /login, and caching that
// under `/app` would show the login screen on the next launch.
const isPageFor = (response, pathname) =>
  response.ok && !response.redirected && new URL(response.url).pathname === pathname

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      // One at a time rather than cache.addAll: a single missing file would
      // otherwise abort the install and leave the app with no offline start.
      await Promise.all(
        PRECACHE.map(async (path) => {
          try {
            const response = await fetch(path, { cache: 'reload' })
            if (response.ok) await cache.put(path, response)
          } catch {
            // Offline mid-install. The fetch handler fills this in later.
          }
        }),
      )
      try {
        const shell = await fetch(FALLBACK, { credentials: 'same-origin', cache: 'reload' })
        if (isPageFor(shell, FALLBACK)) await cache.put(FALLBACK, shell)
      } catch {
        // Same.
      }
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // Keyed by path, not by full URL: the home screen shortcut opens `/app?new=1`
    // and should still be served by the cached `/app`.
    const key = url.pathname
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const cached = await cache.match(key)
        if (cached) {
          // Paint now, pick up a newer page for the next launch.
          event.waitUntil(
            (async () => {
              try {
                const fresh = await fetch(request, { cache: 'reload' })
                if (isPageFor(fresh, key)) await cache.put(key, fresh)
              } catch {
                // Offline. The cached page was already served.
              }
            })(),
          )
          return cached
        }
        try {
          const response = await fetch(request)
          if (isPageFor(response, key)) await cache.put(key, response.clone())
          return response
        } catch (err) {
          const fallback = await cache.match(FALLBACK)
          if (fallback) return fallback
          throw err
        }
      })(),
    )
    return
  }

  if (isAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const cached = await cache.match(request)
        if (cached) return cached
        const response = await fetch(request)
        if (response.ok) await cache.put(request, response.clone())
        return response
      })(),
    )
  }
})

// A reminder or a focus alert arriving from the per-minute cron
// (src/server/services/reminders.ts, src/server/services/focus.ts).
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    // A push with no readable payload still deserves a notification.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Todo', {
      body: data.body || 'A task is due.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      // One notification per task or focus session: a re-send replaces it
      // rather than stacking.
      tag: data.tag || data.taskId || 'todo-reminder',
      data: { url: data.url || FALLBACK },
    }),
  )
})

// Tapping one opens what it's about (the task, or the Focus timer), in a
// window that's already open when there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || FALLBACK
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((c) => new URL(c.url).origin === self.location.origin)
      if (open) {
        await open.focus()
        if ('navigate' in open) await open.navigate(url)
        return
      }
      await self.clients.openWindow(url)
    })(),
  )
})

// Signing out drops every page and asset copy: someone else's session must not
// paint the last account's screen.
self.addEventListener('message', (event) => {
  if (event.data !== 'clear-cache') return
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))))
})
