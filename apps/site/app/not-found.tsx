import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import Link from "next/link"
import { baseOptions } from "@/lib/layout.shared"

// Next's default 404 had no way back. This one keeps the site's header and
// points at the two places worth going. Next adds the noindex itself.
export const metadata: Metadata = {
  title: "Page not found",
}

export default function NotFound() {
  return (
    <HomeLayout {...baseOptions()}>
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
        <h1 className="text-3xl font-[510] tracking-[-0.022em]">This page doesn&apos;t exist</h1>
        <p className="text-fd-muted-foreground">The link may be old, or a docs page may have moved. The docs list every page.</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Link href="/docs" className="inline-flex h-8 items-center rounded-full bg-fd-primary px-3 text-[13px] font-[510] text-fd-primary-foreground">
            Read the docs
          </Link>
          <Link href="/" className="inline-flex h-8 items-center rounded-full px-3 text-[13px] font-[510] ring-1 ring-fd-border ring-inset">
            Go to the home page
          </Link>
        </div>
      </div>
    </HomeLayout>
  )
}
