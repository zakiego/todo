// Whether anyone new can make an account. Off unless SIGNUP_ENABLED is "true"
// (a var in cloudflare.config.ts, or a line in .dev.vars locally), so the public
// landing page can go up before accounts open. Better Auth enforces it on the
// server; the login screen and the landing page only read it to hide the way in.
export interface SignupEnv {
  SIGNUP_ENABLED?: string
}

export const signupEnabled = (env: SignupEnv) => env.SIGNUP_ENABLED === 'true'
