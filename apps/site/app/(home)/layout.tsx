import Link from "next/link"
import "@/components/landing/landing.css"
import { TodoMark } from "@/lib/layout.shared"
import { appName, githubUrl } from "@/lib/shared"

const FOOTER_LINKS = [
  { href: "/docs", text: "Docs" },
  { href: "/docs/changelog", text: "Changelog" },
  { href: githubUrl, text: "GitHub", external: true },
  { href: "/llms.txt", text: "llms.txt", plain: true },
]

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <div className="lp-root">
      <a href="#main" className="lp-skip">
        Skip to content
      </a>
      <header className="lp-header">
        <div className="lp-header-in">
          <Link href="/" className="lp-brand">
            <TodoMark />
            {appName}
          </Link>
          <nav aria-label="Main" className="lp-navs">
            <Link href="/docs" className="lp-nav">
              Docs
            </Link>
            <a href={githubUrl} className="lp-nav lp-nav-out">
              GitHub <span aria-hidden="true">↗</span>
            </a>
            {/* The app is on the same host but not part of this site, so it's a
                plain link with no client-side routing. */}
            <a href="/app" className="lp-nav">
              App
            </a>
          </nav>
        </div>
      </header>
      {children}
      <footer className="lp-footer">
        <p>
          <span className="lp-mono">todo.zakiego.com</span>
          <span aria-hidden="true"> · </span>
          built by{" "}<a href="https://zakiego.com">Zakiego</a>
        </p>
        <nav aria-label="Footer">
          {FOOTER_LINKS.map((l) =>
            l.external ? (
              <a key={l.href} href={l.href}>
                {l.text} <span aria-hidden="true">↗</span>
              </a>
            ) : l.plain ? (
              <a key={l.href} href={l.href}>
                {l.text}
              </a>
            ) : (
              <Link key={l.href} href={l.href}>
                {l.text}
              </Link>
            ),
          )}
        </nav>
      </footer>
    </div>
  )
}
