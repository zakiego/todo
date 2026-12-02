import type { ComponentProps } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, BellRing, CalendarRange, CircleSlash, ListTree, MoonStar, WifiOff } from 'lucide-react'
import { AssistantDemo } from '@/components/landing/demos/AssistantDemo'
import { FocusDemo } from '@/components/landing/demos/FocusDemo'
import { HeroDemo } from '@/components/landing/demos/HeroDemo'
import { Button } from '@/components/ui/button'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Separator } from '@/components/ui/separator'

// The public landing page at `/` (the router's `/welcome`, src/lib/app-paths.ts).
// Its main button opens the app at `/app`, which asks a signed-out visitor to
// sign in, and the docs live beside it at `/docs` (the site in apps/site). The
// demos are illustrations built with the vendored stageshow kit
// (components/landing), drawn from the app's own components.

const GITHUB_URL = 'https://github.com/zakiego/todo'

// The docs, changelog and llms.txt are the static site's, outside the router,
// so they're plain links.
const FOOTER_LINKS = [
  { href: '/docs', label: 'Docs' },
  { href: '/docs/changelog', label: 'Changelog' },
  { href: GITHUB_URL, label: 'GitHub', external: true },
  { href: '/llms.txt', label: 'llms.txt' },
]

const DETAILS = [
  {
    icon: ListTree,
    title: 'Sub-tasks as deep as you need',
    text: 'Break tasks into steps as deep as you like, and moving a parent moves the whole tree.',
  },
  {
    icon: CalendarRange,
    title: 'Plan by the week',
    text: 'Give a task a week instead of a day, and it waits under This week without counting toward Today.',
  },
  {
    icon: CircleSlash,
    title: 'Cancel instead of pretending',
    text: 'Mark a task cancelled, with a reason if you like, so Completed only shows what you finished.',
  },
  {
    icon: BellRing,
    title: 'Reminders on your phone',
    text: 'Push notifications arrive at the time you set, in your timezone, even with Todo closed.',
  },
  {
    icon: WifiOff,
    title: 'Keeps going without a signal',
    text: 'Offline changes show up right away and sync once you’re back online, while the app stays open.',
  },
  {
    icon: MoonStar,
    title: 'Easy on the eyes at night',
    text: 'Warm paper by day and near-black at night, following your system unless you pick one.',
  },
]

type Cta = { label: string; to: string; search?: { mode: 'signup' } }

/** One label per intent: the same primary action in the header, hero and close. */
function primaryCta(signedIn: boolean, signupOpen: boolean): Cta {
  if (!signedIn && signupOpen) return { label: 'Create an account', to: '/login', search: { mode: 'signup' } }
  // The app's home; a signed-out visit there goes on to sign in.
  return { label: 'Open the app', to: '/' }
}

function CtaButton({ cta, ...props }: { cta: Cta } & ComponentProps<typeof Button>) {
  return (
    <Button render={<Link to={cta.to} search={cta.search} />} {...props}>
      {cta.label}
    </Button>
  )
}

function Brand() {
  return (
    <span className="flex items-center gap-2.5">
      <span aria-hidden className="size-3.5 rounded-full bg-brand" />
      <span className="text-lg font-bold tracking-tight">Todo</span>
    </span>
  )
}

export function Welcome({ signedIn, signupOpen }: { signedIn: boolean; signupOpen: boolean }) {
  const cta = primaryCta(signedIn, signupOpen)
  // While sign-up is open the header also offers Sign in for people who
  // already have an account; otherwise the primary action already is it.
  const showSignIn = !signedIn && signupOpen

  return (
    <div data-smooth-scroll className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4 sm:px-8">
        <Link to="/welcome" aria-label="Todo, home" className="rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <Brand />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          <Button variant="ghost" size="sm" render={<a href="/docs" />}>
            Docs
          </Button>
          <Button variant="ghost" size="sm" render={<a href={GITHUB_URL} />} className="hidden sm:inline-flex">
            GitHub
            <ArrowUpRight aria-hidden />
          </Button>
          {showSignIn && (
            <Button variant="ghost" size="sm" render={<Link to="/login" />}>
              Sign in
            </Button>
          )}
          <CtaButton cta={cta} size="sm" />
        </nav>
      </header>

      <main>
        <section aria-labelledby="hero-title" className="mx-auto max-w-6xl px-4 pt-8 sm:px-8 sm:pt-12">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm text-muted-foreground">
            <span aria-hidden className="size-2 rounded-full bg-brand" />
            Experimental
          </p>
          <h1 id="hero-title" className="max-w-3xl text-4xl leading-[1.08] font-bold tracking-[-0.03em] text-balance sm:text-6xl">
            Write tasks the way you’d say them
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-pretty text-muted-foreground">
            Type “call mom today 7pm #family !high” and Todo picks out the date, time, tag and priority for you, in English or Indonesian.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <CtaButton cta={cta} size="lg" />
            <Button variant="outline" size="lg" render={<a href="/docs" />}>
              Read the docs
            </Button>
          </div>
          {/* Sign-up is behind SIGNUP_ENABLED; say so rather than leave a stranger at a sign-in form */}
          {!signedIn && !signupOpen && (
            <p className="mt-4 text-sm text-pretty text-muted-foreground">
              New accounts aren’t open yet, so only existing users can sign in for now.
            </p>
          )}
        </section>

        <div className="mx-auto mt-10 max-w-6xl sm:mt-12">
          <HeroDemo />
        </div>

        <section id="focus" aria-labelledby="focus-title" className="mx-auto grid max-w-6xl scroll-mt-8 items-center gap-10 px-4 py-20 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-16 lg:py-28">
          <div className="flex max-w-xl flex-col gap-4">
            <h2 id="focus-title" className="text-3xl leading-tight font-bold tracking-[-0.02em] text-balance sm:text-4xl">
              A focus timer that keeps your notes with each session
            </h2>
            <p className="text-lg leading-relaxed text-pretty text-muted-foreground">
              Jot things down in the scratchpad while you work. When you stop, your notes move into that session’s history and the pad starts clean.
            </p>
            <p className="leading-relaxed text-pretty text-muted-foreground">
              A second pad holds what’s next and moves onto the scratchpad when your next session starts.
            </p>
          </div>
          <FocusDemo />
        </section>

        <section aria-labelledby="assistant-title" className="mx-auto grid max-w-6xl items-center gap-10 px-4 pb-20 sm:px-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16 lg:pb-28">
          <div className="flex max-w-xl flex-col gap-4 lg:order-last">
            <h2 id="assistant-title" className="text-3xl leading-tight font-bold tracking-[-0.02em] text-balance sm:text-4xl">
              Let the assistant move your tasks around for you
            </h2>
            <p className="text-lg leading-relaxed text-pretty text-muted-foreground">
              Ask the assistant to push today’s leftovers to tomorrow and it makes the change while you watch.
            </p>
            <p className="leading-relaxed text-pretty text-muted-foreground">
              The same tools work over MCP, so your own AI tools can manage your tasks after you sign in.
            </p>
          </div>
          <AssistantDemo />
        </section>

        <section aria-labelledby="details-title" className="mx-auto max-w-6xl px-4 pb-20 sm:px-8 lg:pb-28">
          <h2 id="details-title" className="max-w-2xl text-3xl leading-tight font-bold tracking-[-0.02em] text-balance sm:text-4xl">
            Small things that make it easy to come back to
          </h2>
          <ul className="mt-10 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {DETAILS.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <Item className="items-start px-0">
                  <ItemMedia variant="icon">
                    <Icon />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{title}</ItemTitle>
                    {/* Each line is a full sentence; the default two-line clamp would cut it */}
                    <ItemDescription className="line-clamp-none">{text}</ItemDescription>
                  </ItemContent>
                </Item>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="close-title" className="mx-auto max-w-6xl px-4 pb-24 sm:px-8">
          <Separator />
          <div className="flex flex-col items-start gap-6 pt-16 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex max-w-xl flex-col gap-3">
              <h2 id="close-title" className="text-3xl leading-tight font-bold tracking-[-0.02em] text-balance sm:text-4xl">
                Give your to-do list a calmer home
              </h2>
              <p className="text-lg leading-relaxed text-pretty text-muted-foreground">
                Use it in the browser or install it on your phone, and your list follows you everywhere you sign in.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <CtaButton cta={cta} size="lg" />
              <Button variant="outline" size="lg" render={<a href="/docs" />}>
                Read the docs
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-6xl px-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
        <Separator />
        <div className="flex flex-wrap items-center justify-between gap-4 pt-6 text-sm text-muted-foreground">
          <span>
            todo.zakiego.com · built by{' '}
            <a href="https://zakiego.com" className="underline-offset-4 hover:text-foreground hover:underline">
              Zakiego
            </a>
          </span>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
            {FOOTER_LINKS.map(({ href, label, external }) => (
              <a key={href} href={href} className="underline-offset-4 hover:text-foreground hover:underline">
                {label}
                {external && <span aria-hidden> ↗</span>}
              </a>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  )
}
