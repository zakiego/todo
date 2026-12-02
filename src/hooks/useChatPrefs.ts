import { useSyncExternalStore } from 'react'
import { DEFAULT_CHAT_SETTINGS, type ChatSettings } from '@/lib/chat'
import { getChatPrefs, subscribeChatPrefs } from '@/lib/chat-prefs'

/** This device's assistant settings. Change them with setChatPrefs. */
export function useChatPrefs(): ChatSettings {
  return useSyncExternalStore(subscribeChatPrefs, getChatPrefs, () => DEFAULT_CHAT_SETTINGS)
}
