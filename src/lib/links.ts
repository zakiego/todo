// Shared URL helpers for task links, used by the services layer (attach +
// metadata fallback) and the editor UI (paste parsing, favicon fallback).

/**
 * Normalize raw user input into an absolute http(s) URL, or null if it isn't
 * one. A missing scheme gets `https://` prefixed so "github.com/foo" works.
 */
export function normalizeUrl(raw: string): string | null {
  let s = raw.trim()
  if (!s) return null
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null
  return u.toString()
}

/** Pull every http(s) URL out of pasted text (split on whitespace/commas), deduped. */
export function extractUrls(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/[\s,]+/)) {
    const url = normalizeUrl(part)
    if (url && !out.includes(url)) out.push(url)
  }
  return out
}

/** Hostname without the www. prefix, the secondary label on a link row. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * Title to show when the page's own metadata is unavailable (private repo,
 * fetch failure). GitHub PRs/issues get the Linear-style "org/repo#123".
 */
export function linkTitleFallback(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    const parts = u.pathname.split('/').filter(Boolean)
    if (host === 'github.com' && parts.length >= 4 && (parts[2] === 'pull' || parts[2] === 'issues')) {
      return `${parts[0]}/${parts[1]}#${parts[3]}`
    }
    if (host === 'github.com' && parts.length >= 2) return `${parts[0]}/${parts[1]}`
    const s = `${host}${u.pathname === '/' ? '' : u.pathname}`
    return s.length > 60 ? `${s.slice(0, 59)}…` : s
  } catch {
    return url
  }
}

/** Favicon-service URL for a link's domain, the fallback when the page didn't declare one. */
export function faviconServiceUrl(url: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(linkHost(url))}&sz=64`
}
