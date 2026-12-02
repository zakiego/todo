// Which lines of a note are folded, kept on the device so a reload opens the
// note the way it was left. MarkdownEditor saves it whenever a fold opens or
// closes and puts it back whenever the text is loaded.
//
// A fold is remembered by its line's number and a hash of the line's text, not
// the text itself. The text can change under it (another device, the
// assistant), so a line that no longer matches its number is looked for by its
// hash, nearest first; one that's gone is dropped. Per device, like the view
// prefs, and sign-out clears it.

const PREFIX = 'todo:folds:'

/** A folded line: its 1-based number and a hash of its text. */
export interface FoldedLine {
  line: number
  hash: string
}

/** A short hash of a line's text (FNV-1a), enough to find it again. */
export function lineHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/**
 * Where the remembered folds are in the text as it is now: each at its own
 * line if that line still matches, or the nearest line with the same text.
 * `line` reads a line by its number, from 1 to `count`. Sorted, no repeats.
 */
export function placeFolds(saved: readonly FoldedLine[], line: (n: number) => string, count: number): number[] {
  const hashes = new Map<string, number[]>()
  const hashAt = (n: number) => lineHash(line(n))
  let indexed = false
  const found = new Set<number>()
  for (const { line: n, hash } of saved) {
    if (n >= 1 && n <= count && hashAt(n) === hash) {
      found.add(n)
      continue
    }
    if (!indexed) {
      for (let i = 1; i <= count; i++) {
        const h = hashAt(i)
        const list = hashes.get(h)
        if (list) list.push(i)
        else hashes.set(h, [i])
      }
      indexed = true
    }
    const candidates = hashes.get(hash)?.filter((c) => !found.has(c))
    if (!candidates?.length) continue
    found.add(candidates.reduce((best, c) => (Math.abs(c - n) < Math.abs(best - n) ? c : best)))
  }
  return [...found].sort((a, b) => a - b)
}

export function readFolds(key: string): FoldedLine[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PREFIX + key) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (f): f is FoldedLine =>
        typeof f === 'object' && f !== null && Number.isInteger(f.line) && typeof f.hash === 'string',
    )
  } catch {
    return []
  }
}

export function writeFolds(key: string, folds: readonly FoldedLine[]): void {
  if (typeof window === 'undefined') return
  try {
    if (folds.length === 0) window.localStorage.removeItem(PREFIX + key)
    else window.localStorage.setItem(PREFIX + key, JSON.stringify(folds))
  } catch {
    // Storage is blocked: folds still work, they just don't outlive the page.
  }
}

/** Forget one note's folds, or (no key) every note's, as sign-out does. */
export function forgetFolds(key?: string): void {
  if (typeof window === 'undefined') return
  try {
    if (key !== undefined) {
      window.localStorage.removeItem(PREFIX + key)
      return
    }
    const keys: string[] = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i)
      if (k?.startsWith(PREFIX)) keys.push(k)
    }
    for (const k of keys) window.localStorage.removeItem(k)
  } catch {
    // Storage is blocked, so nothing was stored.
  }
}
