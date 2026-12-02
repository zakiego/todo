import type { BaseLayoutProps, LinkItemType } from "fumadocs-ui/layouts/shared"
import { appName, githubUrl } from "./shared"

// The app's mark (public/favicon.svg in the app): an amber dot on an ink tile.
// The tile stays ink in both themes, like the app's icon.
export function TodoMark({ className = "size-6 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="8" fill="#111111" />
      <circle cx="16" cy="16" r="6.5" fill="#f4b942" />
    </svg>
  )
}

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="flex items-center gap-2 font-semibold tracking-tight">
          <TodoMark />
          {appName}
        </span>
      ),
    },
    githubUrl,
    links: [{ text: "Docs", url: "/docs", active: "nested-url" }, appLink],
  }
}

// The app lives on the same host under /app, not in this site, so it's a plain
// link with no client-side routing.
export const appLink: LinkItemType = {
  text: "Open the app",
  url: "/app",
  external: true,
}
