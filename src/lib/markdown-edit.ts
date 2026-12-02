// Markdown list editing, so a notes field keeps its lists, numbering and
// checkboxes in shape while you type: Enter carries a list on, Tab and
// Shift+Tab move lines in and out a level, Backspace takes a marker off. The
// text stays plain markdown, exactly as typed. Each function takes the field's
// text and selection and returns the next ones, or null to leave the key to the
// editor; MarkdownEditor (src/components) binds them to its keys. A task's box
// is [ ] open, [/] in progress, [x] done or [-] cancelled.

/** A field's text and its selection, as offsets into the text. */
export interface TextState {
  value: string
  start: number
  end: number
}

/** One level of indentation: a tab, 4 columns wide like CommonMark's tab stop. */
const TAB = '\t'
export const TAB_WIDTH = 4

// The start of a list item: its indentation, a bullet (- * +) or a number (1.
// or 1)), the space after that, and a task box ([ ], [/], [x] or [-]) when it has one.
const ITEM = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(?:(\[[ xX/-]\])(?=[ \t]|$)[ \t]*)?/

// "[]", "[ ]", "[/]" or "[-]" at the start of a line, maybe after a marker: typed with
// a space after it, it's a checkbox.
const BOX_SHORTCUT = /^([ \t]*)(?:([-*+]|\d{1,9}[.)])[ \t]+)?\[([ /-])?\]$/

export interface ListItem {
  indent: string
  /** The bullet, or the number and its delimiter, as written. */
  marker: string
  /** A numbered item's number; null for a bullet. */
  number: number | null
  /** '.' or ')' after a number; empty for a bullet. */
  delimiter: string
  /** The space between the marker and what follows. */
  gap: string
  /** '[ ]', '[/]', '[-]', '[x]' or '[X]', or null when it isn't a task. */
  box: string | null
  /** Where the box's [ sits in the line; -1 without one. */
  boxAt: number
  /** Where the item's own text starts in the line. */
  textAt: number
}

export type TaskState = 'open' | 'progress' | 'done' | 'cancelled'

/** What a task's box says: [ ] open, [/] in progress, [x] done, [-] cancelled. */
export function taskState(box: string): TaskState {
  return box === '[/]' ? 'progress' : box === '[-]' ? 'cancelled' : box === '[ ]' ? 'open' : 'done'
}

/** The list item a line starts, or null when it isn't one. */
export function listItem(line: string): ListItem | null {
  const m = ITEM.exec(line)
  if (!m) return null
  const bullet: string | undefined = m[2]
  const delimiter = m[4] ?? ''
  const marker = bullet ?? m[3] + delimiter
  const gap = m[5]
  const box: string | undefined = m[6]
  return {
    indent: m[1],
    marker,
    number: bullet ? null : Number(m[3]),
    delimiter,
    gap,
    box: box ?? null,
    boxAt: box ? m[1].length + marker.length + gap.length : -1,
    textAt: m[0].length,
  }
}

// The start of the item after this one: the same indentation and marker, the
// next number, and an empty box if it's a task.
function nextOpening(item: ListItem): string {
  const marker = item.number === null ? item.marker : `${item.number + 1}${item.delimiter}`
  return item.indent + marker + item.gap + (item.box ? '[ ] ' : '')
}

function lineStart(value: string, pos: number): number {
  return pos === 0 ? 0 : value.lastIndexOf('\n', pos - 1) + 1
}

function lineEnd(value: string, pos: number): number {
  const at = value.indexOf('\n', pos)
  return at === -1 ? value.length : at
}

/** The spaces and tabs a line starts with. */
export function leadingWhitespace(line: string): string {
  return /^[ \t]*/.exec(line)![0]
}

/** How far a run of indentation reaches, a tab going on to the next stop. */
export function indentColumns(ws: string): number {
  let col = 0
  for (const ch of ws) col = ch === TAB ? col - (col % TAB_WIDTH) + TAB_WIDTH : col + 1
  return col
}

const isGap = (ch: string | undefined) => ch === ' ' || ch === TAB

function splice(s: TextState, from: number, to: number, text: string): TextState {
  const caret = from + text.length
  return { value: s.value.slice(0, from) + text + s.value.slice(to), start: caret, end: caret }
}

// The edits that work a line at a time see the text as lines, and a place in
// it as a line and a column.
interface Pos {
  line: number
  col: number
}

function toPos(lines: string[], offset: number): Pos {
  let line = 0
  while (line < lines.length - 1 && offset > lines[line].length) {
    offset -= lines[line].length + 1
    line++
  }
  return { line, col: offset }
}

function toOffset(lines: string[], { line, col }: Pos): number {
  let offset = col
  for (let i = 0; i < line; i++) offset += lines[i].length + 1
  return offset
}

// The text as `next` (the same lines, changed), with the selection carried
// over line by line. `isStart` marks the start of a selection that isn't
// empty.
function remap(
  s: TextState,
  lines: string[],
  next: string[],
  col: (p: Pos, isStart: boolean) => number,
): TextState {
  const move = (offset: number, isStart: boolean) => {
    const p = toPos(lines, offset)
    return toOffset(next, { line: p.line, col: col(p, isStart) })
  }
  const collapsed = s.start === s.end
  const start = move(s.start, !collapsed)
  return { value: next.join('\n'), start, end: collapsed ? start : move(s.end, false) }
}

// The lines a selection touches. One that ends at the very start of a line
// leaves that line out, as when whole lines are selected.
function touched(s: TextState) {
  const lines = s.value.split('\n')
  const first = toPos(lines, s.start).line
  const end = toPos(lines, s.end)
  const last = end.line > first && end.col === 0 ? end.line - 1 : end.line
  return { lines, first, last }
}

/**
 * Enter. In a list, the next line starts the next item: the same indentation
 * and marker, the number after it, or an empty box, with the text after the
 * caret moving down into it and the items below numbered again. On an empty
 * item it steps out a level instead, and at the left margin it ends the list.
 * A plain indented line keeps its indentation.
 */
export function enter(s: TextState): TextState | null {
  const { value, start, end } = s
  const from = lineStart(value, start)
  const to = lineEnd(value, start)
  const line = value.slice(from, to)
  const item = listItem(line)
  const textAt = item ? item.textAt : leadingWhitespace(line).length
  if (!textAt || start - from < textAt) return null
  if (!line.slice(textAt).trim() && end <= to) {
    if (item && !item.indent) return { value: value.slice(0, from) + value.slice(to), start: from, end: from }
    return outdent({ value, start, end: start })
  }
  let left = start
  while (left > from + textAt && isGap(value[left - 1])) left--
  let right = end
  while (isGap(value[right])) right++
  const next = splice(s, left, right, '\n' + (item ? nextOpening(item) : line.slice(0, textAt)))
  return item?.number != null ? renumber(next) : next
}

/**
 * Shift+Enter: a new line inside the item, one level in so it lines up with
 * the item's text, with no marker of its own. A plain indented line keeps its
 * indentation.
 */
export function softBreak(s: TextState): TextState | null {
  const from = lineStart(s.value, s.start)
  const line = s.value.slice(from, lineEnd(s.value, s.start))
  const item = listItem(line)
  const textAt = item ? item.textAt : leadingWhitespace(line).length
  if (!textAt || s.start - from < textAt) return null
  return splice(s, s.start, s.end, '\n' + (item ? item.indent + TAB : line.slice(0, textAt)))
}

/**
 * Tab: every line the selection touches goes in a level, a list item as a
 * whole wherever the caret is in it. On a plain line with nothing selected, a
 * tab goes in at the caret, as in any editor.
 */
export function indent(s: TextState): TextState {
  const { lines, first, last } = touched(s)
  if (s.start === s.end && !listItem(lines[first])) return splice(s, s.start, s.end, TAB)
  const next = lines.slice()
  for (let i = first; i <= last; i++) {
    if (first < last && !lines[i].trim()) continue
    next[i] = TAB + lines[i]
  }
  // A selection that starts at the left margin keeps its lines whole.
  const moved = remap(s, lines, next, (p, isStart) =>
    next[p.line] !== lines[p.line] && !(isStart && p.col === 0) ? p.col + 1 : p.col,
  )
  return renumber(moved, first, last)
}

/**
 * Shift+Tab: every line the selection touches comes out a level, back to the
 * indentation of the line it sits under, or one tab stop if that's further
 * back.
 */
export function outdent(s: TextState): TextState {
  const { lines, first, last } = touched(s)
  const next = lines.slice()
  const cut = new Map<number, { was: number; now: number }>()
  for (let i = first; i <= last; i++) {
    const ws = leadingWhitespace(lines[i])
    if (!ws) continue
    const to = shallower(lines, i, ws)
    next[i] = to + lines[i].slice(ws.length)
    cut.set(i, { was: ws.length, now: to.length })
  }
  if (!cut.size) return s
  const moved = remap(s, lines, next, (p) => {
    const c = cut.get(p.line)
    if (!c) return p.col
    return p.col >= c.was ? p.col - c.was + c.now : Math.min(p.col, c.now)
  })
  return renumber(moved, first, last)
}

// Where line i's indentation `ws` goes when it comes out a level: to that of
// the nearest line above it that's less indented (the item it's nested
// under), so a list indented with spaces stays in step, unless that's more
// than one tab stop back.
function shallower(lines: string[], i: number, ws: string): string {
  const cols = indentColumns(ws)
  const stop = Math.ceil(cols / TAB_WIDTH) * TAB_WIDTH - TAB_WIDTH
  for (let j = i - 1; j >= 0 && lines[j].trim(); j--) {
    const above = leadingWhitespace(lines[j])
    if (indentColumns(above) < cols) {
      if (indentColumns(above) >= stop) return above
      break
    }
  }
  let out = ''
  for (const ch of ws) {
    if (indentColumns(out + ch) > stop) break
    out += ch
  }
  return out + ' '.repeat(stop - indentColumns(out))
}

/**
 * Backspace right after a list marker (and its box) takes them off and leaves
 * the line's text, and its indentation, where they were. On a plain line,
 * right after its indentation, it takes one level off.
 */
export function deleteMarker(s: TextState): TextState | null {
  if (s.start !== s.end) return null
  const from = lineStart(s.value, s.start)
  const line = s.value.slice(from, lineEnd(s.value, s.start))
  const item = listItem(line)
  if (!item) {
    const ws = leadingWhitespace(line)
    return ws && s.start - from === ws.length ? outdent(s) : null
  }
  if (s.start - from !== item.textAt) return null
  const keep = from + item.indent.length
  return { value: s.value.slice(0, keep) + s.value.slice(s.start), start: keep, end: keep }
}

/**
 * The space after "[]" at the start of a line: it makes that a checkbox,
 * "- [ ] ". "[/]" makes one in progress, "[-]" a cancelled one.
 */
export function expandBox(s: TextState): TextState | null {
  if (s.start !== s.end) return null
  const from = lineStart(s.value, s.start)
  const m = BOX_SHORTCUT.exec(s.value.slice(from, s.start))
  // "- [ ]" needs no help: the space makes it a task as it is.
  if (!m || (m[2] && m[3])) return null
  return splice(s, from, s.start, `${m[1]}${m[2] ?? '-'} [${m[3] ?? ' '}] `)
}

/**
 * Cmd/Ctrl+Enter: the lines the selection touches become tasks. Once they all
 * are, it ticks them (one in progress or cancelled counts as not done), or clears them
 * when every one is ticked.
 */
export function toggleTasks(s: TextState): TextState {
  const { lines, first, last } = touched(s)
  const rows: number[] = []
  for (let i = first; i <= last; i++) if (first === last || lines[i].trim()) rows.push(i)
  const items = rows.map((i) => listItem(lines[i]))
  const next = lines.slice()
  const added = new Map<number, { at: number; length: number }>()
  if (items.every((item) => item?.box)) {
    const mark = items.some((item) => taskState(item!.box!) !== 'done') ? 'x' : ' '
    rows.forEach((i, k) => {
      const at = items[k]!.boxAt + 1
      next[i] = lines[i].slice(0, at) + mark + lines[i].slice(at + 1)
    })
  } else {
    rows.forEach((i, k) => {
      const item = items[k]
      if (item?.box) return
      const at = item ? item.textAt : leadingWhitespace(lines[i]).length
      const box = item ? '[ ] ' : '- [ ] '
      next[i] = lines[i].slice(0, at) + box + lines[i].slice(at)
      added.set(i, { at, length: box.length })
    })
  }
  return remap(s, lines, next, (p) => {
    const a = added.get(p.line)
    return a && p.col >= a.at ? p.col + a.length : p.col
  })
}

/**
 * Cmd/Ctrl+Shift+Enter: the lines the selection touches become tasks in
 * progress, "- [/] ", or go back to open when they all are already.
 */
export function toggleProgress(s: TextState): TextState {
  return toggleMark(s, '/')
}

/**
 * Cmd/Ctrl+Alt+Enter: the lines the selection touches become cancelled tasks,
 * "- [-] ", or go back to open when they all are already.
 */
export function toggleCancelled(s: TextState): TextState {
  return toggleMark(s, '-')
}

function toggleMark(s: TextState, to: '/' | '-'): TextState {
  const { lines, first, last } = touched(s)
  const rows: number[] = []
  for (let i = first; i <= last; i++) if (first === last || lines[i].trim()) rows.push(i)
  const items = rows.map((i) => listItem(lines[i]))
  const mark = items.every((item) => item?.box === `[${to}]`) ? ' ' : to
  const next = lines.slice()
  const added = new Map<number, { at: number; length: number }>()
  rows.forEach((i, k) => {
    const item = items[k]
    if (item?.box) {
      const at = item.boxAt + 1
      next[i] = lines[i].slice(0, at) + mark + lines[i].slice(at + 1)
      return
    }
    const at = item ? item.textAt : leadingWhitespace(lines[i]).length
    const box = `${item ? '' : '- '}[${mark}] `
    next[i] = lines[i].slice(0, at) + box + lines[i].slice(at)
    added.set(i, { at, length: box.length })
  })
  return remap(s, lines, next, (p) => {
    const a = added.get(p.line)
    return a && p.col >= a.at ? p.col + a.length : p.col
  })
}

export type InlineMark = 'strong' | 'em' | 'strike' | 'code'

// What each one is written with. Italic is _x_, so it never reads as half of
// a **bold**; an *x* typed by hand still counts when it's taken off.
const MARK: Record<InlineMark, string> = { strong: '**', em: '_', strike: '~~', code: '`' }

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch)
const isSpace = (ch: string | undefined) => ch === ' ' || ch === TAB

const HEADING = /^(#{1,6})[ \t]+/

// Where a line's own text starts: after its indentation, list marker or #s.
function textStart(line: string): number {
  const item = listItem(line)
  if (item) return item.textAt
  const ws = leadingWhitespace(line)
  const heading = ws ? null : HEADING.exec(line)
  return heading ? heading[0].length : ws.length
}

// The delimiter wrapping text from..to, just outside it or just inside it, or
// null. For italic, a lone * counts too, but not one that's half of a **.
function wrapping(value: string, from: number, to: number, style: InlineMark) {
  const marks = style === 'em' ? ['_', '*'] : [MARK[style]]
  for (const mark of marks) {
    const n = mark.length
    const lone = (at: number) => mark !== '*' || value[at] !== '*'
    if (value.slice(from - n, from) === mark && value.slice(to, to + n) === mark && lone(from - n - 1) && lone(to + n)) {
      return { open: from - n, close: to, n }
    }
    if (
      to - from > 2 * n &&
      value.slice(from, from + n) === mark &&
      value.slice(to - n, to) === mark &&
      lone(from + n) &&
      lone(to - n - 1)
    ) {
      return { open: from, close: to - n, n }
    }
  }
  return null
}

/**
 * Bold, italic, strikethrough or code (Cmd+B, Cmd+I, Cmd+Shift+X, Cmd+E): the
 * selection gets the markup, or loses it when every line of it has it
 * already. Each line is wrapped on its own, leaving out its list marker and
 * the space at either end, since markup can't run across lines. With nothing
 * selected it works on the word at the caret, or puts in an empty pair to type
 * into.
 */
export function toggleInline(s: TextState, style: InlineMark): TextState {
  const { value } = s
  const mark = MARK[style]
  const collapsed = s.start === s.end
  let { start, end } = s
  if (collapsed) {
    while (isWordChar(value[start - 1])) start--
    while (isWordChar(value[end])) end++
    if (start === end) {
      const caret = start + mark.length
      return { value: value.slice(0, start) + mark + mark + value.slice(start), start: caret, end: caret }
    }
  }
  const runs: { from: number; to: number }[] = []
  for (let from = lineStart(value, start); from <= end; ) {
    const to = lineEnd(value, from)
    let a = Math.max(start, from + textStart(value.slice(from, to)))
    let b = Math.min(end, to)
    while (a < b && isSpace(value[a])) a++
    while (b > a && isSpace(value[b - 1])) b--
    if (a < b) runs.push({ from: a, to: b })
    from = to + 1
  }
  if (!runs.length) return s
  const found = runs.map((r) => wrapping(value, r.from, r.to, style))
  const off = found.every(Boolean)
  let out = ''
  let last = 0
  let shift = 0
  // Where each run's text (inside its markup) lands in the new text.
  const inner: { from: number; to: number }[] = []
  runs.forEach((r, k) => {
    const w = found[k]
    if (off) {
      const { open, close, n } = w!
      out += value.slice(last, open) + value.slice(open + n, close)
      last = close + n
      inner.push({ from: open + shift, to: close - n + shift })
      shift -= 2 * n
    } else if (w) {
      inner.push({ from: r.from + shift, to: r.to + shift })
    } else {
      out += value.slice(last, r.from) + mark + value.slice(r.from, r.to) + mark
      last = r.to
      inner.push({ from: r.from + shift + mark.length, to: r.to + shift + mark.length })
      shift += 2 * mark.length
    }
  })
  const next = out + value.slice(last)
  // A caret stays where it was in its word; a selection covers the text it wrapped.
  if (collapsed) {
    const caret = inner[0].from + (s.start - start)
    return { value: next, start: caret, end: caret }
  }
  return { value: next, start: inner[0].from, end: inner[inner.length - 1].to }
}

export type BlockKind = 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'task'

/** What a line is: plain text, a heading, or a kind of list item. */
export function blockKind(line: string): BlockKind {
  const item = listItem(line)
  if (item) return item.box ? 'task' : item.number === null ? 'bullet' : 'number'
  const heading = leadingWhitespace(line) ? null : HEADING.exec(line)
  return heading ? (`h${Math.min(heading[1].length, 3)}` as BlockKind) : 'text'
}

const OPENING: Record<BlockKind, string> = {
  text: '',
  h1: '# ',
  h2: '## ',
  h3: '### ',
  bullet: '- ',
  number: '1. ',
  task: '- [ ] ',
}

/**
 * "Turn into": the lines the selection touches become `kind`, keeping their
 * text (and, as list items or text, their indentation; a heading sits at the
 * margin). When they all are that already, they go back to plain text. A
 * numbered run is numbered again.
 */
export function setBlock(s: TextState, kind: BlockKind): TextState {
  const { lines, first, last } = touched(s)
  const rows: number[] = []
  for (let i = first; i <= last; i++) if (first === last || lines[i].trim()) rows.push(i)
  const to = rows.every((i) => blockKind(lines[i]) === kind) ? 'text' : kind
  const next = lines.slice()
  const prefix = new Map<number, { was: number; now: number }>()
  for (const i of rows) {
    const line = lines[i]
    const at = textStart(line)
    const keep = to.startsWith('h') ? '' : (listItem(line)?.indent ?? leadingWhitespace(line))
    const opening = keep + OPENING[to]
    next[i] = opening + line.slice(at)
    prefix.set(i, { was: at, now: opening.length })
  }
  // A selection that starts at the left margin keeps its lines whole.
  const moved = remap(s, lines, next, (p, isStart) => {
    const c = prefix.get(p.line)
    if (!c || (isStart && p.col === 0)) return p.col
    return Math.max(c.now, p.col - c.was + c.now)
  })
  return renumber(moved, first, last)
}

/**
 * Numbers the numbered lists again in the blocks (runs of lines with no blank
 * one between) around lines `from` to `to`: one after another, a list at the
 * left margin from the number it starts at and a nested one from 1.
 */
function renumber(s: TextState, from?: number, to?: number): TextState {
  const lines = s.value.split('\n')
  let top = from ?? toPos(lines, s.start).line
  let bottom = to ?? top
  // A blank line is a block of its own, not a way into the ones around it.
  if (lines[top].trim()) while (top > 0 && lines[top - 1].trim()) top--
  if (lines[bottom].trim()) while (bottom < lines.length - 1 && lines[bottom + 1].trim()) bottom++
  const next = lines.slice()
  const moved = new Map<number, { at: number; was: number; now: number }>()
  // The lists still open, innermost last, each with the number it's up to.
  const runs: { cols: number; delimiter: string; next: number }[] = []
  for (let i = top; i <= bottom; i++) {
    const line = lines[i]
    if (!line.trim()) {
      runs.length = 0
      continue
    }
    const cols = indentColumns(leadingWhitespace(line))
    while (runs.length && runs[runs.length - 1].cols > cols) runs.pop()
    let run = runs.length && runs[runs.length - 1].cols === cols ? runs[runs.length - 1] : undefined
    const item = listItem(line)
    // A bullet or plain text at a list's depth ends it; deeper, it's inside an item.
    if (item?.number == null) {
      if (run) runs.pop()
      continue
    }
    if (run && run.delimiter !== item.delimiter) {
      runs.pop()
      run = undefined
    }
    const n = run ? run.next : cols === 0 ? item.number : 1
    if (run) run.next = n + 1
    else runs.push({ cols, delimiter: item.delimiter, next: n + 1 })
    if (n !== item.number) {
      const digits = item.marker.length - item.delimiter.length
      next[i] = item.indent + n + line.slice(item.indent.length + digits)
      moved.set(i, { at: item.indent.length, was: digits, now: String(n).length })
    }
  }
  if (!moved.size) return s
  return remap(s, lines, next, (p) => {
    const m = moved.get(p.line)
    if (!m || p.col <= m.at) return p.col
    return p.col >= m.at + m.was ? p.col + m.now - m.was : m.at + m.now
  })
}

/**
 * The one run of text that turns `before` into `after`, so the editor can make
 * the change as a single edit (and a single undo step) rather than replacing
 * all of it.
 */
export function textEdit(before: string, after: string): { start: number; end: number; text: string } {
  const most = Math.min(before.length, after.length)
  let start = 0
  while (start < most && before[start] === after[start]) start++
  let tail = 0
  while (tail < most - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) }
}
