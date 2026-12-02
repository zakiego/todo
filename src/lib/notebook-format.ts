// How a notebook reads: its name, its page in a line, when it was last changed.
// Pure, shared by the server (the list's previews) and the app.
import { formatDayShort, todayISO, toISODate } from './date'

export const UNTITLED = 'Untitled'

/** A notebook's name: its title, or Untitled. */
export function notebookName(title: string): string {
  return title.trim() || UNTITLED
}

/** The page in a line, for a list: its first line with something on it, markers off. */
export function notebookPreview(text: string, max = 120): string {
  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX/-]\]\s+)?|\d+[.)]\s+|>\s*)/, '')
      .replace(/[*_~`]/g, '')
      .trim()
    if (line) return line.length > max ? `${line.slice(0, max - 1)}…` : line
  }
  return ''
}

/** When a notebook was last changed: "14:05" today, "Yesterday", or its day. */
export function editedLabel(at: number, now: number = Date.now()): string {
  const d = new Date(at)
  const day = toISODate(d)
  const today = todayISO(new Date(now))
  if (day === today) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const yesterday = toISODate(new Date(new Date(now).setDate(new Date(now).getDate() - 1)))
  if (day === yesterday) return 'Yesterday'
  return formatDayShort(day, today)
}
