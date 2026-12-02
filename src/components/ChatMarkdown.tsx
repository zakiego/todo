import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { closeOpenMarkdown, splitFinished } from '@/lib/chat-markdown'
import { cn } from '@/lib/utils'

// The assistant's replies are Markdown. Raw HTML in them shows as the text it is,
// never rendered ("Fix <b> rendering" keeps its word), and links open in a new
// tab. Images show as their alt text: a page
// a task links to could plant one whose URL carries data off as it loads. While
// a reply streams in, whatever span it's in the middle of is closed so it
// renders the way it will once finished, and only its last block is parsed again
// with each flush: the ones above it won't change, however long it gets.

// Turns the tree's html nodes into text before anything can render them.
function htmlAsText() {
  const walk = (node: any) => {
    if (node.type === 'html') node.type = 'text'
    node.children?.forEach(walk)
  }
  return walk
}

const plugins = [remarkGfm, htmlAsText]

const components: Components = {
  img: ({ alt }) => (alt ? <span className="text-muted-foreground">[{alt}]</span> : null),
  // select-text and the callout: unlike the app's own links (app.css), a reply's
  // are for copying and previewing too.
  a: ({ node: _, ...props }) => (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium underline underline-offset-2 select-text [-webkit-touch-callout:default]"
    />
  ),
  p: ({ node: _, ...props }) => <p {...props} className="my-2 first:mt-0 last:mb-0" />,
  ul: ({ node: _, ...props }) => <ul {...props} className="my-2 list-disc space-y-1 ps-5 first:mt-0 last:mb-0" />,
  ol: ({ node: _, ...props }) => <ol {...props} className="my-2 list-decimal space-y-1 ps-5 first:mt-0 last:mb-0" />,
  li: ({ node: _, ...props }) => <li {...props} className="ps-0.5 marker:text-muted-foreground" />,
  h1: ({ node: _, ...props }) => <h3 {...props} className="mb-1.5 mt-3 font-semibold first:mt-0" />,
  h2: ({ node: _, ...props }) => <h3 {...props} className="mb-1.5 mt-3 font-semibold first:mt-0" />,
  h3: ({ node: _, ...props }) => <h3 {...props} className="mb-1.5 mt-3 font-semibold first:mt-0" />,
  h4: ({ node: _, ...props }) => <h4 {...props} className="mb-1 mt-2.5 font-semibold first:mt-0" />,
  blockquote: ({ node: _, ...props }) => (
    <blockquote {...props} className="my-2 border-s-2 border-border ps-3 text-muted-foreground" />
  ),
  hr: () => <hr className="my-3 border-dashed border-border" />,
  pre: ({ node: _, ...props }) => (
    <pre {...props} className="my-2 overflow-x-auto rounded-xl bg-muted px-3 py-2.5 text-[13px] leading-relaxed" />
  ),
  code: ({ node: _, className, ...props }) => (
    // Inside a <pre> it's a block, and the <pre> already looks the part.
    <code
      {...props}
      className={cn(
        'font-mono text-[0.9em] [:not(pre)>&]:rounded-md [:not(pre)>&]:bg-muted [:not(pre)>&]:px-1 [:not(pre)>&]:py-0.5',
        className,
      )}
    />
  ),
  table: ({ node: _, ...props }) => (
    <div className="my-2 overflow-x-auto">
      <table {...props} className="w-full border-collapse text-[13px]" />
    </div>
  ),
  th: ({ node: _, ...props }) => <th {...props} className="border-b border-border px-2 py-1 text-start font-semibold" />,
  td: ({ node: _, ...props }) => <td {...props} className="border-b border-dashed border-border px-2 py-1" />,
}

const Block = memo(function Block({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={plugins} components={components}>
      {text}
    </Markdown>
  )
})

export const ChatMarkdown = memo(function ChatMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const { finished, tail } = streaming ? splitFinished(text) : { finished: [], tail: text }
  return (
    <div dir="auto" className="break-words leading-relaxed">
      {finished.map((block, i) => (
        <Block key={i} text={block} />
      ))}
      <Block text={streaming ? closeOpenMarkdown(tail) : tail} />
    </div>
  )
})
