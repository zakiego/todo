// How wide the docked assistant panel is on this device, set by dragging its
// left edge. Per device, like the chat prefs: a big monitor can give it more
// room than a laptop. Null means the default, which follows the window
// (CHAT_DEFAULT_WIDTH); a dragged width is a fixed number of pixels, kept in
// bounds by clampChatWidth whenever it's used, so a smaller window never ends
// up with a panel wider than the page.

const KEY = 'todo:chat-width'

/** The panel's width until it's dragged: about a third of the window. */
export const CHAT_DEFAULT_WIDTH = 'clamp(20rem, 30vw, 27rem)'

export const CHAT_MIN_WIDTH = 320
export const CHAT_MAX_WIDTH = 720
/** Room the page keeps beside the panel, so it never squeezes the lists away. */
const PAGE_MIN_WIDTH = 480

/** A width the panel can take in a window this wide. */
export function clampChatWidth(width: number, viewport: number): number {
  const max = Math.max(CHAT_MIN_WIDTH, Math.min(CHAT_MAX_WIDTH, viewport - PAGE_MIN_WIDTH))
  return Math.round(Math.min(max, Math.max(CHAT_MIN_WIDTH, width)))
}

/** The width as CSS: the dragged one in bounds, or the default. */
export function chatWidthCss(width: number | null, viewport: number): string {
  return width === null ? CHAT_DEFAULT_WIDTH : `${clampChatWidth(width, viewport)}px`
}

function read(): number | null {
  if (typeof window === 'undefined') return null
  try {
    const n = Number(window.localStorage.getItem(KEY))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

let current: number | null | undefined
const listeners = new Set<() => void>()

export function getChatWidth(): number | null {
  if (current === undefined) current = read()
  return current
}

/** Keep a width, or null to go back to the default. */
export function setChatWidth(width: number | null): void {
  current = width === null ? null : Math.round(width)
  try {
    if (current === null) window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, String(current))
  } catch {
    // Private mode or over quota: it still applies here, it just won't stick.
  }
  for (const l of listeners) l()
}

export function subscribeChatWidth(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
