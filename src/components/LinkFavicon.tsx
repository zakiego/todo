import { useMemo, useState } from 'react'
import { Globe } from 'lucide-react'
import { cn } from '@/lib/utils'
import { faviconServiceUrl } from '@/lib/links'

// Favicon with a fallback chain: the page's own icon → favicon service → globe.
// Size is set via `className` (defaults to size-4); shared by the editor's link
// rows and the compact link preview on task rows.
export function LinkFavicon({
  link,
  className,
}: {
  link: { url: string; faviconUrl: string | null }
  className?: string
}) {
  const sources = useMemo(
    () => [link.faviconUrl, faviconServiceUrl(link.url)].filter((s): s is string => !!s),
    [link.faviconUrl, link.url],
  )
  const [idx, setIdx] = useState(0)
  const src = sources[idx]
  if (!src) return <Globe className={cn('size-4 shrink-0 text-muted-foreground', className)} />
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className={cn('size-4 shrink-0 rounded-sm', className)}
      onError={() => setIdx(idx + 1)}
    />
  )
}
