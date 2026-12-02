import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as settingsFns from '@/server/settings'
import { needsInstallHint } from '@/lib/standalone'

// Turning reminders on for this browser: ask permission, subscribe to the push
// service with the app's VAPID public key, and hand the subscription to the
// server, which is what the per-minute cron sends to.
//
// iOS only allows any of this in an app added to the Home Screen, and the
// subscription belongs to the browser, not the account, so this is per device,
// and the UI says so.
const pushConfigQuery = {
  queryKey: ['push-config'] as const,
  queryFn: () => settingsFns.fetchPushConfig(),
  staleTime: 60_000,
}

// The VAPID public key travels as base64url; subscribe() wants the raw bytes.
function applicationServerKey(base64url: string): ArrayBuffer {
  const padded = base64url.padEnd(base64url.length + ((4 - (base64url.length % 4)) % 4), '=')
  const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer as ArrayBuffer
}

export function usePushNotifications() {
  const config = useQuery(pushConfigQuery)
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window

  // Whether this browser already has a subscription (it survives restarts).
  useEffect(() => {
    if (!supported) return setSubscribed(false)
    let cancelled = false
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => !cancelled && setSubscribed(!!sub))
      .catch(() => !cancelled && setSubscribed(false))
    return () => {
      cancelled = true
    }
  }, [supported])

  const enable = useCallback(async () => {
    const publicKey = config.data?.publicKey
    if (!publicKey) return
    setBusy(true)
    setError(null)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setError(
          permission === 'denied'
            ? 'Notifications are blocked for this site in your browser settings.'
            : 'Notifications need permission.',
        )
        return
      }
      // serviceWorker.ready never resolves when there's no worker at all, in
      // `pnpm dev`, where it's deliberately not registered, so don't wait for
      // ever on it.
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("This build has no service worker, so it can't receive reminders.")), 5000),
        ),
      ])
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(publicKey),
        }))
      const keys = subscription.toJSON().keys
      if (!keys?.p256dh || !keys.auth) throw new Error('The browser gave no encryption keys.')
      await settingsFns.savePushSubscription({
        data: {
          endpoint: subscription.endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          userAgent: navigator.userAgent.slice(0, 400),
        },
      })
      // Reminders are resolved in the account's timezone, so make sure it's the
      // one this device is in.
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
      if (tz && tz !== config.data?.timezone) await settingsFns.saveTimezone({ data: { timezone: tz } })
      setSubscribed(true)
      await config.refetch()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not turn reminders on.')
    } finally {
      setBusy(false)
    }
  }, [config])

  const disable = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      const subscription = await registration?.pushManager.getSubscription()
      if (subscription) {
        await settingsFns.deletePushSubscription({ data: { endpoint: subscription.endpoint } })
        await subscription.unsubscribe()
      }
      setSubscribed(false)
      await config.refetch()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not turn reminders off.')
    } finally {
      setBusy(false)
    }
  }, [config])

  return {
    supported,
    /** VAPID keys are set on the server (see README → Deploy). */
    configured: !!config.data?.publicKey,
    /** The server couldn't say, a network blip, not a missing key. */
    unreachable: config.isError,
    /** iOS only allows notifications in a Home Screen app. */
    needsInstall: needsInstallHint(),
    subscribed: subscribed === true,
    loading: config.isPending || subscribed === null,
    busy,
    error,
    timezone: config.data?.timezone ?? null,
    enable,
    disable,
  }
}
