// The assistant's settings on this device: the model, how hard it thinks, and
// what it may change without asking. Picked under the message box and sent
// with every request (the server checks them again, see parseChatSettings).
// Per device, like the focus prefs: a phone can stay on a quick model while
// the desktop thinks harder.
import { DEFAULT_CHAT_SETTINGS, parseChatSettings, type ChatSettings } from './chat'

const KEY = 'todo:chat-prefs'

function read(): ChatSettings {
  if (typeof window === 'undefined') return DEFAULT_CHAT_SETTINGS
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw ? parseChatSettings(JSON.parse(raw)) : DEFAULT_CHAT_SETTINGS
  } catch {
    return DEFAULT_CHAT_SETTINGS
  }
}

let current: ChatSettings | null = null
const listeners = new Set<() => void>()

export function getChatPrefs(): ChatSettings {
  current ??= read()
  return current
}

export function setChatPrefs(patch: Partial<ChatSettings>): void {
  current = parseChatSettings({ ...getChatPrefs(), ...patch })
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Private mode or over quota: it still applies here, it just won't stick.
  }
  for (const l of listeners) l()
}

// Another tab changing them counts too.
function onStorage(e: StorageEvent) {
  if (e.key !== KEY) return
  current = read()
  for (const l of listeners) l()
}

export function subscribeChatPrefs(listener: () => void): () => void {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}
