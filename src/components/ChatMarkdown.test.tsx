import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChatMarkdown } from './ChatMarkdown'

const html = (text: string, streaming = false) => renderToStaticMarkup(<ChatMarkdown text={text} streaming={streaming} />)

describe('ChatMarkdown', () => {
  it('shows raw HTML as the text it is, keeping the word', () => {
    expect(html('Fix <b> rendering')).toContain('Fix &lt;b&gt; rendering')
    expect(html('<script>alert(1)</script>')).not.toContain('<script>')
    expect(html('<div onclick="x()">hi</div>')).not.toContain('<div onclick')
  })

  it('renders a reply the same while it streams, block by block', () => {
    const reply = '# Plan\n\nFirst **bold** line.\n\nSecond line.'
    expect(html(reply, true).replace(/\n/g, '')).toBe(html(reply).replace(/\n/g, ''))
  })

  it('closes a span cut off mid-word while streaming', () => {
    expect(html('Done.\n\n**Due tod', true)).toContain('<strong>Due tod</strong>')
  })
})
