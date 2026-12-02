// Server functions for reading the current session from the client/router.
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { getSessionUser } from './session'
import { signupEnabled, type SignupEnv } from './signup'

export interface SessionUser {
  id: string
  name: string
  email: string
  image: string | null
}

// Used by the root route's beforeLoad to gate the app. Returns null when signed out.
export const getSession = createServerFn({ method: 'GET' }).handler(async (): Promise<SessionUser | null> => {
  const u = await getSessionUser()
  if (!u) return null
  return { id: u.id, name: u.name, email: u.email, image: u.image ?? null }
})

// Whether the sign-up form is offered (the login screen's toggle, the landing
// page's call to action). The server refuses a sign-up either way while it's off.
export const getSignupEnabled = createServerFn({ method: 'GET' }).handler(async (): Promise<boolean> =>
  signupEnabled(env as unknown as SignupEnv),
)
