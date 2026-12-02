import { ArrowRightIcon, CloudIcon, KeyboardIcon, NotebookPenIcon, PlugIcon, SparklesIcon, TimerIcon, type LucideIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { TodoMark } from "@/lib/layout.shared"
import { appName, githubUrl, headline, siteDescription, siteImage, siteUrl } from "@/lib/shared"

const homeTitle = `${appName}: ${headline.toLowerCase()}`

export const metadata: Metadata = {
  title: { absolute: homeTitle },
  alternates: { canonical: "/" },
  // Page-level openGraph replaces the layout's, so it's complete here.
  openGraph: { type: "website", siteName: appName, locale: "en_US", url: "/", title: homeTitle, description: siteDescription, images: [siteImage] },
  twitter: { card: "summary_large_image", title: homeTitle, description: siteDescription, images: [siteImage] },
}

type Point = { href: string; title: string; line: string; icon: LucideIcon }

// Everything deeper lives in the docs. Each card links to the page that
// explains it instead of explaining it here.
const SECTIONS: { id: string; title: string; dim: string; points: Point[] }[] = [
  {
    id: "day",
    title: "Tasks, focus and notes",
    dim: "in one calm app",
    points: [
      { href: "/docs/features#quick-add", title: "Quick add reads your words", line: "Dates, tags, priority and project come out of the title, in English or Indonesian", icon: KeyboardIcon },
      { href: "/docs/features#focus-and-timer", title: "A focus timer with notes", line: "Each session takes the scratchpad into its history when it ends", icon: TimerIcon },
      { href: "/docs/features#notes", title: "Notebooks and mindmaps", line: "Markdown notes with checkboxes and folding, next to your tasks", icon: NotebookPenIcon },
    ],
  },
  {
    id: "open",
    title: "Open to your AI tools",
    dim: "and your own server",
    points: [
      { href: "/docs/assistant", title: "An assistant in the app", line: "Ask it to move today's leftovers and it does, asking first if you want", icon: SparklesIcon },
      { href: "/docs/mcp", title: "MCP, REST and a feed", line: "claude.ai and other clients read and change your tasks", icon: PlugIcon },
      { href: "/docs/deployment", title: "Deploy your own", line: "One Cloudflare Worker and a D1 database, deployed on every push", icon: CloudIcon },
    ],
  },
]

const SHOTS = "/docs/screenshots"

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: appName,
  description: siteDescription,
  url: siteUrl,
  image: `${siteUrl}${siteImage.url}`,
  applicationCategory: "ProductivityApplication",
  operatingSystem: "Web",
  author: { "@type": "Person", name: "Zakiego", url: "https://zakiego.com" },
  sameAs: githubUrl,
}

export default function HomePage() {
  return (
    <main id="main" className="lp-main">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="lp-wrap lp-hero" aria-labelledby="hero">
        <p className="lp-experimental">Experimental</p>
        <div className="lp-intro">
          <h1 id="hero" className="lp-h1">
            {headline}
          </h1>
          <div className="lp-intro-side">
            <p className="lp-lede">Type “Call mom tomorrow 7pm #family” and Todo fills in the date, time and tag</p>
            <div className="lp-cta-row">
              <Link href="/docs" className="lp-cta">
                Read the docs
              </Link>
              <a href="/app" className="lp-cta lp-cta-ghost">
                Open the app
              </a>
            </div>
          </div>
        </div>
        <figure className="lp-stagebox">
          <picture className="lp-shot">
            <source media="(max-width: 639px) and (prefers-color-scheme: dark)" srcSet={`${SHOTS}/today-phone-dark.webp`} width={780} height={1688} />
            <source media="(max-width: 639px)" srcSet={`${SHOTS}/today-phone-light.webp`} width={780} height={1688} />
            <source media="(prefers-color-scheme: dark)" srcSet={`${SHOTS}/today-desktop-dark.webp`} width={2560} height={1600} />
            <img
              src={`${SHOTS}/today-desktop-light.webp`}
              width={2560}
              height={1600}
              alt="The Today view: an overdue task, five tasks for today with times, projects, tags and priorities, and one task planned for this week"
              fetchPriority="high"
            />
          </picture>
          <figcaption className="lp-caption">The Today view, with made-up tasks</figcaption>
        </figure>
      </section>

      {SECTIONS.map((section) => (
        <div key={section.id} className="lp-contents">
          <hr className="lp-rule" />
          <section className="lp-wrap lp-section" aria-labelledby={section.id}>
            <h2 id={section.id} className="lp-h2">
              {section.title} <span className="lp-h2-dim">{section.dim}</span>
            </h2>
            <ul className="lp-bento">
              {section.points.map(({ href, title, line, icon: Icon }) => (
                <li key={href}>
                  <Link href={href} className="lp-card">
                    <span className="lp-card-icon" aria-hidden="true">
                      <Icon />
                    </span>
                    <div>
                      <h3 className="lp-card-title">
                        {title}
                        <ArrowRightIcon aria-hidden="true" className="lp-card-arrow" />
                      </h3>
                      <p className="lp-card-text">{line}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ))}

      <hr className="lp-rule" />

      <section className="lp-wrap lp-close" aria-labelledby="close">
        <span className="lp-close-mark" aria-hidden="true">
          <TodoMark className="lp-close-svg" />
        </span>
        <h2 id="close" className="lp-h2">
          Give your to-do list a calmer home
        </h2>
        <div className="lp-cta-row">
          <Link href="/docs" className="lp-cta lp-cta-big">
            Read the docs
          </Link>
          <a href="/app" className="lp-cta lp-cta-ghost lp-cta-big">
            Open the app
          </a>
        </div>
      </section>

      <hr className="lp-rule" />
    </main>
  )
}
