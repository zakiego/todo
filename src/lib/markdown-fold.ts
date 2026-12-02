// What a line of markdown folds away in MarkdownEditor: a heading the lines up
// to the next heading of its level or above, a list item its sub-items (every
// line indented deeper than it), and a notebook's "Acme:" label what's under
// it up to the next label or heading. Blank lines at the end stay showing, so
// the gap before the next section doesn't fold with it.
import { indentColumns, leadingWhitespace, listItem } from './markdown-edit'
import { previewLine } from './markdown-preview'

/** A line naming the list under it, "Acme:", in an editor with numberTicks. */
export const LABEL = /^\S.*:\s*$/

type Head = { kind: 'heading'; level: number } | { kind: 'label' } | { kind: 'item'; columns: number }

// The same order MarkdownEditor draws a line in: a list item, then a label,
// then a heading. An indented line that isn't an item heads nothing.
function head(text: string, labels: boolean): Head | null {
  const item = listItem(text)
  if (item) return { kind: 'item', columns: indentColumns(item.indent) }
  if (leadingWhitespace(text)) return null
  if (labels && LABEL.test(text)) return { kind: 'label' }
  const heading = previewLine(text).heading
  return heading ? { kind: 'heading', level: heading.level } : null
}

const blank = (text: string) => text.trim() === ''

/**
 * The last line (1-based) that line `n` folds away, or null when there's
 * nothing under it to fold. `line` reads a line by its number, from 1 to
 * `count`.
 */
export function foldEnd(line: (n: number) => string, count: number, n: number, labels = false): number | null {
  const h = head(line(n), labels)
  if (!h) return null
  let end = n
  for (let i = n + 1; i <= count; i++) {
    const text = line(i)
    if (blank(text)) continue
    if (h.kind === 'item') {
      if (indentColumns(leadingWhitespace(text)) <= h.columns) break
    } else {
      const next = head(text, labels)
      if (next?.kind === 'heading' && (h.kind === 'label' || next.level <= h.level)) break
      if (next?.kind === 'label' && h.kind === 'label') break
    }
    end = i
  }
  return end > n ? end : null
}
