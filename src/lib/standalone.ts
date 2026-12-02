// Is this an Apple device, and is the app running from the Home Screen?
//
// Safari has no beforeinstallprompt and no install button, so on iOS the only
// way in is the share menu. Both the reminders section and the install card ask
// the same question, which is why these live here rather than in a hook.

export function isApple(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  )
}

/** An iPhone or iPad still in Safari, where the app is worth installing. */
export function needsInstallHint(): boolean {
  return isApple() && !isStandalone()
}
