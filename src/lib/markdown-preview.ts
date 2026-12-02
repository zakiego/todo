// How MarkdownEditor draws a line of markdown, worked out from the line alone:
// its indentation becomes padding, a list marker becomes a bullet, a number or
// a checkbox, a heading's # marks go, and **bold**, *italic*, `code` and
// ~~strike~~ show as what they mean. The text underneath stays as typed.
import { TAB_WIDTH, indentColumns, leadingWhitespace, listItem, taskState, type TaskState } from './markdown-edit'

export type MarkerKind = 'bullet' | 'number' | 'task'

export type InlineStyle = 'strong' | 'em' | 'code' | 'strike'

export interface Span {
  from: number
  to: number
}

export interface LinePreview {
  /** How long the line's indentation is: hidden and drawn as padding instead. */
  indent: number
  /** How many levels deep that is, a level being a tab (4 columns). */
  level: number
  /**
   * The list marker, drawn in place of everything from the start of the line
   * to the item's text (`to`): a bullet, the number, or a checkbox showing its
   * task's state.
   */
  marker: { to: number; kind: MarkerKind; label: string; state: TaskState | null } | null
  /** A heading: its level, and where its "## " ends. */
  heading: { level: number; to: number } | null
  /** What the inline markup styles. */
  marks: (Span & { style: InlineStyle })[]
  /** The markup itself (the ** and ` around a word), hidden off the line being edited. */
  syntax: Span[]
}

const HEADING = /^(#{1,6})[ \t]+/

// Code first, so nothing inside it is read as markup. A delimiter has to touch
// the text it wraps, so "a * b * c" and snake_case stay as they are.
const INLINE: { style: InlineStyle; re: RegExp }[] = [
  { style: 'code', re: /`([^`]+)`/g },
  { style: 'strong', re: /(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g },
  { style: 'strike', re: /~~(?=\S)(.+?)(?<=\S)~~/g },
  { style: 'em', re: /(?<![*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![*\w])|(?<![_\w])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![_\w])/g },
]

const DELIMITER: Record<InlineStyle, number> = { code: 1, strong: 2, strike: 2, em: 1 }

/** A line as plain words, for where it isn't drawn: no marker, no # marks, no markup. */
export function plainLine(text: string): string {
  const p = previewLine(text)
  const from = p.marker?.to ?? p.heading?.to ?? p.indent
  let out = ''
  let at = from
  for (const s of [...p.syntax].sort((a, b) => a.from - b.from)) {
    out += text.slice(at, s.from)
    at = s.to
  }
  return out + text.slice(at)
}

export function previewLine(text: string): LinePreview {
  const ws = leadingWhitespace(text)
  const item = listItem(text)
  const heading = !ws && !item ? HEADING.exec(text) : null
  const start = item ? item.textAt : heading ? heading[0].length : ws.length
  const marks: LinePreview['marks'] = []
  const syntax: Span[] = []
  const code: Span[] = []
  const overlaps = (a: Span, spans: Span[]) => spans.some((b) => a.from < b.to && a.to > b.from)
  for (const { style, re } of INLINE) {
    re.lastIndex = start
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const from = m.index
      const to = from + m[0].length
      const d = DELIMITER[style]
      const open = { from, to: from + d }
      const close = { from: to - d, to }
      // Not inside code, and not sharing a delimiter with markup already read.
      if (style !== 'code' && overlaps({ from, to }, code)) continue
      if (overlaps(open, syntax) || overlaps(close, syntax)) continue
      if (style === 'code') code.push({ from, to })
      marks.push({ from: open.to, to: close.from, style })
      syntax.push(open, close)
    }
  }
  return {
    indent: ws.length,
    level: indentColumns(ws) / TAB_WIDTH,
    marker: item
      ? {
          to: item.textAt,
          kind: item.box ? 'task' : item.number === null ? 'bullet' : 'number',
          label: item.marker,
          state: item.box ? taskState(item.box) : null,
        }
      : null,
    heading: heading ? { level: heading[1].length, to: heading[0].length } : null,
    marks,
    syntax,
  }
}
