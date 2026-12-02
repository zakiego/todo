// Registering (and un-registering) the service worker that makes the app open
// offline. Production only: in dev it would serve yesterday's modules back to
// Vite and make every change look like it didn't happen.
export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  if (!import.meta.env.PROD) {
    // A worker left over from a production visit on the same origin (localhost,
    // a preview build) would do exactly that, so clear it out.
    void navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => void r.unregister()))
    return
  }
  const register = () =>
    void navigator.serviceWorker
      .register('/sw.js')
      .then(watchForUpdates)
      .catch(() => {
        // No worker means no offline start, which is the old behaviour.
      })
  // Registering competes with the app's own first load, so it waits for it:
  // but by the time React runs an effect the page is often loaded already, and
  // then the load event is never coming.
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })

  // A shell served from cache can outlive the build it was made for. If it then
  // asks for a chunk the new build no longer has, reload into the new one
  // instead of dying on a half-loaded route.
  window.addEventListener('vite:preloadError', () => window.location.reload())
}

// Deploys have to be picked up by the worker, which only checks /sw.js when the
// page loads. An installed app is usually resumed, not loaded, so check again
// every time it comes back to the foreground.
function watchForUpdates(registration: ServiceWorkerRegistration): void {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void registration.update().catch(() => {})
  })
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing
    // No controller means this is the first install on this device, and there's
    // nothing to update from.
    if (!worker || !navigator.serviceWorker.controller) return
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'installed') return
      // Never reload on its own: the new build is ready, but the user may be
      // halfway through typing a task.
      void import('sonner').then(({ toast }) => {
        toast('Todo was updated', {
          duration: Infinity,
          action: { label: 'Reload', onClick: () => window.location.reload() },
        })
      })
    })
  })
}

/** Drop the cached pages and assets, on sign-out, with the task snapshot. */
export function clearServiceWorkerCache(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.controller?.postMessage('clear-cache')
}
