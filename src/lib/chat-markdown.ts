// A reply streams in a few words at a time, so its Markdown is often cut off
// mid-span: "**Due tod", "use `pnpm", an open ``` fence. Rendered as is, the
// half-written span shows raw asterisks and backticks until the closing marker
// arrives. closeOpenMarkdown closes whatever is still open, so a streaming reply
// renders the way the finished one will.

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/**
 * Splits a reply still streaming into the blocks that are done and the one being
 * written, so only that last one has to be parsed again. A block ends at a blank
 * line outside a code fence, with the next line neither indented nor a list item:
 * those could still belong to the list above. Each part is valid Markdown alone;
 * the finished reply is parsed whole.
 */
export function splitFinished(text: string): { finished: string[]; tail: string } {
  const finished: string[] = []
  let fence: string | null = null
  let start = 0
  let offset = 0
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = FENCE.exec(line)
    if (fence === null && m) fence = m[1]
    else if (fence !== null && m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null
    offset += line.length + 1
    const next = lines[i + 1]
    if (fence === null && !line.trim() && next?.trim() && !/^(\s|[-*+] |\d+[.)] )/.test(next)) {
      const block = text.slice(start, offset)
      if (block.trim()) finished.push(block)
      start = offset
    }
  }
  return { finished, tail: text.slice(start) }
}

/** `text` with any open code fence, inline code, bold or strikethrough closed. */
export function closeOpenMarkdown(text: string): string {
  // A fence that's still open swallows everything after it: close it and stop.
  let fence: string | null = null
  let paragraphStart = 0
  let offset = 0
  for (const line of text.split('\n')) {
    const m = FENCE.exec(line)
    if (fence === null && m) fence = m[1]
    else if (fence !== null && m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) {
      fence = null
      paragraphStart = offset + line.length + 1
    } else if (fence === null && !line.trim()) {
      paragraphStart = offset + line.length + 1
    }
    offset += line.length + 1
  }
  if (fence !== null) return `${text}\n${fence}`

  // Inline spans never cross a blank line, so only the last paragraph can
  // still have one open.
  const tail = text.slice(paragraphStart)
  const open: { marker: string; at: number }[] = []
  let i = 0
  while (i < tail.length) {
    if (tail[i] === '\\') {
      i += 2
      continue
    }
    if (tail[i] === '`') {
      let n = 1
      while (tail[i + n] === '`') n++
      const marker = '`'.repeat(n)
      const close = tail.indexOf(marker, i + n)
      if (close === -1) {
        open.push({ marker, at: i })
        break
      }
      i = close + n
      continue
    }
    const marker = tail.startsWith('**', i) ? '**' : tail.startsWith('~~', i) ? '~~' : null
    if (marker) {
      if (open.at(-1)?.marker === marker) open.pop()
      else open.push({ marker, at: i })
      i += 2
      continue
    }
    i++
  }
  if (!open.length) return text

  // A marker with nothing after it yet ("Done.\n\n**") would close into an
  // empty span ("****" is a horizontal rule): drop it until its words arrive.
  let base = text
  const last = open[open.length - 1]
  if (!tail.slice(last.at + last.marker.length).trim()) {
    open.pop()
    base = text.slice(0, paragraphStart + last.at)
  }
  // The closers go before any trailing space: "**Due **" isn't bold.
  return base.trimEnd() + open.map((o) => o.marker).reverse().join('')
}
