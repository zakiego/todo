import { memo, useState } from 'react'
import { AlertCircle, Ban, Check, ChevronRight, CircleAlert, Copy, RotateCcw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemFooter, ItemTitle } from '@/components/ui/item'
import { Marker, MarkerContent } from '@/components/ui/marker'
import { Message, MessageContent, MessageFooter } from '@/components/ui/message'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Spinner } from '@/components/ui/spinner'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { useTaskEditor } from './TaskEditorProvider'
import { ChatMarkdown } from './ChatMarkdown'
import { canRegenerate, replyBlocks, stepsSummary, type ChatMessage, type ChatToolPart } from '@/lib/chat'
import { taskCollection } from '@/lib/collections'
import { cn } from '@/lib/utils'

// The conversation: what the user wrote on the right in bubbles, the replies
// on the left as plain text, with what the assistant looked up or changed
// folded into one line per run and each change it asked about as a card. The
// view follows the bottom as the reply writes in; scroll up to read and a
// button takes you back down. No message is pinned to the top: that needs a
// spacer under a short reply, which left a screen of blank space below it and
// a sliced line of the message before at the top.

export interface MessageActions {
  regenerate: () => void
  retry: () => void
  answer: (yes: boolean) => void
}

const ENDED: Record<NonNullable<ChatMessage['ended']>, string> = {
  stopped: 'Stopped.',
  refused: "Claude didn't answer this one.",
  limit: 'The reply ran too long and stopped here.',
}

export function ChatMessages({
  messages,
  streaming,
  error,
  retry,
  interrupted,
  actions,
}: {
  messages: ChatMessage[]
  streaming: boolean
  error: string | null
  /** Retry can carry the last reply on. */
  retry: boolean
  /** The last reply broke off part-way, as the conversation was found. */
  interrupted: boolean
  actions: MessageActions
}) {
  const last = messages.at(-1)
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller className="flex-1">
        <MessageScrollerViewport aria-label="Conversation">
          <MessageScrollerContent
            // Screen readers announce the reply once it's done, not word by word.
            aria-busy={streaming}
            className="gap-6 px-4 py-4"
          >
            {messages.map((m) => (
              <MessageScrollerItem key={m.id} messageId={m.id}>
                {m.role === 'user' ? (
                  <UserBubble message={m} />
                ) : (
                  <Reply
                    message={m}
                    live={streaming && m === last}
                    isLast={m === last}
                    // Retry stands in for writing it again while it's offered.
                    busy={streaming || !!error || interrupted}
                    actions={actions}
                  />
                )}
              </MessageScrollerItem>
            ))}
            {!streaming && (error || interrupted) && (
              <MessageScrollerItem messageId="chat-error">
                <Alert variant={error ? 'destructive' : 'default'} className="rounded-xl">
                  <AlertCircle />
                  <AlertTitle>{error ? "The reply didn't go through" : "This reply didn't finish"}</AlertTitle>
                  {error && <AlertDescription>{error}</AlertDescription>}
                  {retry && (
                    <div className="col-start-2 mt-2">
                      <Button size="sm" variant="outline" onClick={actions.retry}>
                        <RotateCcw data-icon="inline-start" />
                        Retry
                      </Button>
                    </div>
                  )}
                </Alert>
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton aria-label="Scroll to the latest message" className="shadow-md" />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}

const UserBubble = memo(function UserBubble({ message }: { message: ChatMessage }) {
  const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')
  return (
    <Message align="end">
      <MessageContent>
        {/* The text it was asked about, above what was typed. */}
        {message.quote && (
          <blockquote className="ms-auto line-clamp-3 max-w-[85%] border-e-2 pe-2.5 text-end text-[13px] leading-5 break-words whitespace-pre-wrap text-muted-foreground">
            {message.quote.text}
          </blockquote>
        )}
        <Bubble variant="secondary" align="end" className="max-w-[85%]">
          <BubbleContent dir="auto" className="rounded-2xl rounded-ee-md px-3.5 text-[15px] whitespace-pre-wrap md:text-sm">
            {text}
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  )
})

const Reply = memo(function Reply({
  message,
  live,
  isLast,
  busy,
  actions,
}: {
  message: ChatMessage
  /** The reply streaming in right now. */
  live: boolean
  isLast: boolean
  /** A reply is streaming, or Retry is on offer: no answering or writing again. */
  busy: boolean
  actions: MessageActions
}) {
  const blocks = replyBlocks(message.parts, isLast)
  const text = message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n')
  const lastPart = message.parts.at(-1)
  // Waiting on Claude: nothing yet, or a tool call just finished and the next
  // words haven't come.
  const thinking = live && (!lastPart || (lastPart.type === 'tool' && lastPart.status !== 'running'))
  return (
    <Message align="start">
      <MessageContent className="gap-3 text-[15px] md:text-sm">
        {blocks.map((b, i) =>
          b.kind === 'text' ? (
            <ChatMarkdown key={i} text={b.text} streaming={live && i === blocks.length - 1} />
          ) : b.kind === 'steps' ? (
            <Activity key={b.steps[0].id} steps={b.steps} live={live} stopped={!!message.ended} />
          ) : b.kind === 'ask' ? (
            <ChangeCard key={b.asks[0].id} parts={b.asks} busy={busy} onAnswer={actions.answer} />
          ) : (
            <ChangeCard key={b.part.id} parts={[b.part]} />
          ),
        )}
        {thinking && (
          <Trace>
            <TraceLine status="running">
              <TraceIcon>
                <Sparkles />
              </TraceIcon>
              <TraceTitle>Thinking</TraceTitle>
            </TraceLine>
          </Trace>
        )}
        {message.ended && (
          <Marker className="text-xs">
            <MarkerContent>{ENDED[message.ended]}</MarkerContent>
          </Marker>
        )}
        {!live && (text || isLast) && (
          <MessageFooter className="-ms-2 gap-0.5 px-0">
            {text && <CopyButton text={text} />}
            {isLast && !busy && canRegenerate(message) && (
              <IconAction label="Write this again" onClick={actions.regenerate}>
                <RotateCcw />
              </IconAction>
            )}
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  )
})

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={onClick}
      aria-label={label}
      title={label}
      // 32px to look at, 40px to hit.
      className="relative text-muted-foreground after:absolute after:-inset-1 hover:text-foreground [&_svg:not([class*='size-'])]:size-3.5"
    >
      {children}
    </Button>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <IconAction
      label={copied ? 'Copied' : 'Copy'}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          },
          () => toast("Couldn't copy the reply."),
        )
      }}
    >
      {copied ? <Check /> : <Copy />}
    </IconAction>
  )
}

// One step's icon: what happened to it. A reply that was stopped never heard
// how its last call went, so that one has none.
function StepIcon({ part, stopped }: { part: ChatToolPart; stopped: boolean }) {
  if (part.status === 'running') return stopped ? null : <Spinner />
  if (part.status === 'error') return <CircleAlert />
  if (part.status === 'declined') return <Ban />
  return <Check />
}

/** The task a step made or changed, if it was just one: tapping the step opens it. */
const taskOf = (part: ChatToolPart) => (part.status === 'done' && part.taskIds?.length === 1 ? part.taskIds[0] : null)

function openTask(open: ReturnType<typeof useTaskEditor>['open'], taskId: string) {
  // Looked up on the tap: the lists refresh a moment after the change.
  const task = taskCollection.get(taskId)
  if (task) open({ task })
  else toast("That task isn't there anymore.")
}

function StepLine({ part, live, stopped }: { part: ChatToolPart; live: boolean; stopped: boolean }) {
  const { open } = useTaskEditor()
  const taskId = taskOf(part)
  const line = (
    <TraceLine status={part.status === 'running' && live ? 'running' : part.status === 'error' ? 'error' : undefined}>
      <TraceIcon>
        <StepIcon part={part} stopped={stopped} />
      </TraceIcon>
      <TraceTitle>
        {part.label}
        {part.status === 'error' && <span className="sr-only"> (failed)</span>}
      </TraceTitle>
      {taskId && (
        // Opens the task editor over the chat.
        <TraceIcon>
          <ChevronRight />
        </TraceIcon>
      )}
    </TraceLine>
  )
  if (!taskId) return line
  return (
    <button type="button" title="Open the task" onClick={() => openTask(open, taskId)}>
      {line}
    </button>
  )
}

// What the assistant looked up or changed, folded into one line: while it
// works, the step it's on; once it's done, what it did and how many steps it
// took, opening to the steps themselves. A single step is just its line.
function Activity({ steps, live, stopped }: { steps: ChatToolPart[]; live: boolean; stopped: boolean }) {
  if (steps.length === 1) {
    return (
      <Trace>
        <StepLine part={steps[0]} live={live} stopped={stopped} />
      </Trace>
    )
  }
  const current = live ? [...steps].reverse().find((s) => s.status === 'running') : undefined
  const failed = steps.every((s) => s.status === 'error')
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger className="items-start">
          <TraceLine status={current ? 'running' : failed ? 'error' : undefined} className="items-start">
            <TraceIcon className="mt-0.5">{current ? <Spinner /> : failed ? <CircleAlert /> : <Check />}</TraceIcon>
            {/* A new key per label, so each step's words settle in instead of snapping. */}
            <TraceTitle
              key={current?.label ?? 'summary'}
              className="line-clamp-2 whitespace-normal [text-wrap:pretty] animate-fade"
            >
              {current ? current.label : stepsSummary(steps)}
            </TraceTitle>
            <TraceDescription>{steps.length} steps</TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Trace>
            {steps.map((part) => (
              <StepLine key={part.id} part={part} live={live} stopped={stopped} />
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

const STATUS: Record<Exclude<ChatToolPart['status'], 'approval'>, { label: (destructive: boolean) => string; done?: true }> = {
  done: { label: (destructive) => (destructive ? 'Deleted' : 'Done'), done: true },
  declined: { label: () => 'Cancelled' },
  error: { label: () => 'Failed' },
  running: { label: () => 'Working' },
}

// A call the assistant was asked about: a delete, or any change while the chat
// confirms changes. While it waits (`onAnswer`), Allow and Cancel; the button
// goes red when any of them deletes something, and sending a message instead
// counts as a no. Once answered, the card stays with how it went.
function ChangeCard({
  parts,
  busy = false,
  onAnswer,
}: {
  parts: ChatToolPart[]
  busy?: boolean
  onAnswer?: (yes: boolean) => void
}) {
  const one = parts.length === 1 ? parts[0] : null
  const question = one ? `${one.asked ?? one.label}?` : 'Go ahead with these?'
  // Several at once: one line each, with what it would send when that's one
  // line (another MCP server's call), so a single Allow isn't given blind.
  const items = one
    ? (one.items ?? [])
    : parts.map((p) => {
        const label = p.asked ?? p.label
        return p.items?.length === 1 ? `${label}: ${p.items[0]}` : label
      })
  // A call stored before the flag existed was always a delete.
  const destructive = parts.map((p) => p.destructive ?? true)
  const deleting = destructive.every(Boolean)
  const status = one && one.status !== 'approval' ? STATUS[one.status] : null
  return (
    <Item variant="outline" size="sm" className="animate-fade rounded-xl bg-card">
      <ItemContent className="min-w-0">
        <ItemTitle className="[overflow-wrap:anywhere]">{question}</ItemTitle>
        {items.length > 0 && (
          <ul className="mt-0.5 flex max-h-40 list-disc flex-col gap-0.5 overflow-y-auto overscroll-contain ps-5 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
            {items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        )}
      </ItemContent>
      {status && one && (
        <ItemActions className="self-start">
          <Badge
            variant={status.done ? 'secondary' : 'outline'}
            className={cn(status.done && 'bg-dot-later/15 text-dot-later', one.status === 'error' && 'text-destructive')}
          >
            {one.status === 'running' && <Spinner />}
            {status.label(one.destructive ?? true)}
          </Badge>
        </ItemActions>
      )}
      {onAnswer && (
        <ItemFooter className="justify-end">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant={destructive.some(Boolean) ? 'destructive' : 'default'}
            disabled={busy}
            onClick={() => onAnswer(true)}
          >
            {deleting ? 'Delete' : 'Allow'}
          </Button>
        </ItemFooter>
      )}
    </Item>
  )
}
