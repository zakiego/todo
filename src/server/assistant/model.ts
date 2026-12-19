// Who answers the chat: Claude through the AI gateway at GATEWAY_URL,
// once GATEWAY_KEY is set (a secret in production, .dev.vars locally) with a
// key for the gateway's app's project. GATEWAY_URL (a var in cloudflare.config.ts)
// says where the gateway is. In development, CHAT_FAKE_MODEL=1 puts a scripted
// stand-in in its place, so the panel can be worked on without a key.
// `vite build` turns import.meta.env.DEV into false, so the stand-in never
// ships.
import { fakeModel } from './fake-model'
import { gatewayModel, type ChatModel } from './gateway'

export interface ChatEnv {
  GATEWAY_URL?: string
  GATEWAY_KEY?: string
  CHAT_FAKE_MODEL?: string
}

const DEFAULT_GATEWAY_URL = 'https://gateway.zakiego.com'

// import.meta.env.DEV is written out in each condition, not behind a helper,
// so the build can see the branch is dead and drop the stand-in with it.
export function chatModelFor(env: ChatEnv): ChatModel | null {
  if (env.GATEWAY_KEY) return gatewayModel(env.GATEWAY_URL || DEFAULT_GATEWAY_URL, env.GATEWAY_KEY)
  if (import.meta.env.DEV && env.CHAT_FAKE_MODEL) return fakeModel()
  return null
}

/** Whether the chat can answer at all, for the panel to say so up front. */
export const chatEnabled = (env: ChatEnv) => !!env.GATEWAY_KEY || (import.meta.env.DEV && !!env.CHAT_FAKE_MODEL)
