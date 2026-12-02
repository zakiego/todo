import { createFileRoute, redirect } from '@tanstack/react-router'
import { SITE_URL } from '@/lib/constants'
import { Welcome } from '@/screens/Welcome'
import { getSignupEnabled } from '@/server/auth-fns'

const TITLE = 'Todo, a calm to-do list that understands what you type'
const DESCRIPTION =
  'Write tasks the way you’d say them and Todo fills in the date, time, tag and priority for you.'
const URL = `${SITE_URL}/`
const IMAGE = `${SITE_URL}/og.png`

// The landing page, served at `/` (src/lib/app-paths.ts).
export const Route = createFileRoute('/welcome')({
  // An app opened from the Home Screen skips the landing page. Icons added
  // before the app moved under /app still open at `/`.
  beforeLoad: () => {
    if (typeof window === 'undefined') return
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
    if (standalone) throw redirect({ to: '/' })
  },
  // Offline or on an error, the page still renders and offers Sign in.
  loader: () => getSignupEnabled().catch(() => false),
  head: () => ({
    meta: [
      { title: TITLE },
      { name: 'description', content: DESCRIPTION },
      { name: 'robots', content: 'index, follow' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: 'Todo' },
      { property: 'og:url', content: URL },
      { property: 'og:title', content: TITLE },
      { property: 'og:description', content: DESCRIPTION },
      { property: 'og:image', content: IMAGE },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { property: 'og:image:alt', content: 'Todo turning “Call mom today 7pm #family !high” into a task with its date, time, tag and priority' },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: TITLE },
      { name: 'twitter:description', content: DESCRIPTION },
      { name: 'twitter:image', content: IMAGE },
      {
        'script:ld+json': {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: 'Todo',
          url: URL,
          description: DESCRIPTION,
          applicationCategory: 'ProductivityApplication',
          operatingSystem: 'Web',
        },
      },
    ],
    links: [{ rel: 'canonical', href: URL }],
  }),
  component: WelcomeRoute,
})

function WelcomeRoute() {
  const signupOpen = Route.useLoaderData()
  const { user } = Route.useRouteContext()
  return <Welcome signedIn={!!user} signupOpen={signupOpen} />
}
