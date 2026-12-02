// Open Graph metadata fetcher for task links. Fetches the page server-side
// (Workers-compatible: plain fetch + regex over a capped slice of HTML, no DOM)
// and never throws: any failure just means empty metadata, and the caller falls
// back to a URL-derived title.

export interface LinkMetadata {
  title: string | null
  description: string | null
  siteName: string | null
  imageUrl: string | null
  faviconUrl: string | null
}

const EMPTY: LinkMetadata = {
  title: null,
  description: null,
  siteName: null,
  imageUrl: null,
  faviconUrl: null,
}

// Generous: the local-dev fetch bridge can take seconds on a cold connection,
// and a failed fetch just means a fallback title. The UI shows a resolving row.
const FETCH_TIMEOUT_MS = 10_000
// og/title/link tags live in <head>; parse only this much of the document.
const MAX_HTML_CHARS = 512 * 1024
// A declared body bigger than this isn't a normal page, skip it entirely.
const MAX_CONTENT_LENGTH = 5 * 1024 * 1024

// Redirects are followed by hand, at most this many, so every hop's host is
// checked before it's fetched (a public page could redirect to a private one).
const MAX_REDIRECTS = 5
const REDIRECTS = new Set([301, 302, 303, 307, 308])

// Hosts we never fetch (SSRF guard). The link itself is still stored, only the
// preview fetch is skipped. The URL parser has already turned every IPv4
// notation (decimal, hex, octal, short forms like 127.1) into a dotted quad, so
// checking dotted quads by range covers them all.
const BLOCKED_IPV4: [base: string, bits: number][] = [
  ['0.0.0.0', 8], // "this network", 0.0.0.0 included
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, where cloud metadata services live
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 3], // multicast, reserved and broadcast, up to 255.255.255.255
]

function ipv4(host: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  if (parts.some((p) => p > 255)) return null
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

function inRange(ip: number, [base, bits]: [string, number]): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return ((ip & mask) >>> 0) === ((ipv4(base)! & mask) >>> 0)
}

function isPrivateHost(hostname: string): boolean {
  // A trailing dot ("localhost.") names the same host.
  const h = hostname.toLowerCase().replace(/\.$/, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true
  // IPv6 literals arrive bracketed. No preview fetches one, which covers ::1,
  // ::, link-local, unique-local and IPv4-mapped ones like [::ffff:7f00:1].
  if (h.startsWith('[') || h.includes(':')) return true
  const ip = ipv4(h)
  return ip !== null && BLOCKED_IPV4.some((range) => inRange(ip, range))
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function clean(raw: string | null, max: number): string | null {
  if (!raw) return null
  const s = decodeEntities(raw).replace(/\s+/g, ' ').trim()
  if (!s) return null
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

// <meta property="og:title" content="…">, tolerates either attribute order.
function metaContent(html: string, key: string): string | null {
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const forward = new RegExp(
    `<meta[^>]*(?:property|name)\\s*=\\s*["']${k}["'][^>]*content\\s*=\\s*["']([^"']*)["']`,
    'i',
  )
  const reverse = new RegExp(
    `<meta[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*(?:property|name)\\s*=\\s*["']${k}["']`,
    'i',
  )
  return html.match(forward)?.[1] ?? html.match(reverse)?.[1] ?? null
}

function iconHref(html: string): string | null {
  const forward = /<link[^>]*rel\s*=\s*["'][^"']*icon[^"']*["'][^>]*href\s*=\s*["']([^"']+)["']/i
  const reverse = /<link[^>]*href\s*=\s*["']([^"']+)["'][^>]*rel\s*=\s*["'][^"']*icon[^"']*["']/i
  return html.match(forward)?.[1] ?? html.match(reverse)?.[1] ?? null
}

function resolve(href: string | null, base: string): string | null {
  if (!href) return null
  try {
    const u = new URL(decodeEntities(href), base)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

async function fetchPublic(start: URL, signal: AbortSignal): Promise<{ res: Response; url: URL } | null> {
  let url = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (isPrivateHost(url.hostname)) return null
    const res = await fetch(url.toString(), {
      redirect: 'manual',
      signal,
      headers: {
        // A browser-ish UA: several sites (incl. GitHub) serve bots a bare page.
        'user-agent': 'Mozilla/5.0 (compatible; TodoLinkPreview/1.0)',
        accept: 'text/html,application/xhtml+xml',
      },
    })
    if (!REDIRECTS.has(res.status)) return { res, url }
    const location = res.headers.get('location')
    await res.body?.cancel().catch(() => {})
    if (!location) return null
    // A relative Location resolves against the hop that sent it.
    url = new URL(location, url)
  }
  return null
}

export async function fetchLinkMetadata(url: string): Promise<LinkMetadata> {
  try {
    const found = await fetchPublic(new URL(url), AbortSignal.timeout(FETCH_TIMEOUT_MS))
    if (!found) return EMPTY
    const { res } = found
    const declaredLength = Number(res.headers.get('content-length') ?? 0)
    if (
      !res.ok ||
      !(res.headers.get('content-type') ?? '').includes('html') ||
      declaredLength > MAX_CONTENT_LENGTH
    ) {
      await res.body?.cancel().catch(() => {})
      return EMPTY
    }
    // res.text() rather than a manual reader loop: workerd's dev fetch bridge
    // stalls on getReader()-based reads. The abort signal still bounds it.
    const html = (await res.text()).slice(0, MAX_HTML_CHARS)
    const base = found.url.toString()
    return {
      title:
        clean(metaContent(html, 'og:title'), 300) ??
        clean(metaContent(html, 'twitter:title'), 300) ??
        clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? null, 300),
      description:
        clean(metaContent(html, 'og:description'), 500) ?? clean(metaContent(html, 'description'), 500),
      siteName: clean(metaContent(html, 'og:site_name'), 100),
      imageUrl: resolve(metaContent(html, 'og:image'), base),
      faviconUrl: resolve(iconHref(html), base),
    }
  } catch {
    return EMPTY
  }
}
