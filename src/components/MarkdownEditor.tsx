import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { history, historyKeymap, insertNewline, isolateHistory, selectAll, standardKeymap } from '@codemirror/commands'
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Facet,
  MapMode,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Line,
  type Range,
  type TransactionSpec,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  placeholder as placeholderText,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import {
  Bold,
  Check,
  CircleCheck,
  CircleDot,
  CircleX,
  ClipboardPaste,
  Code,
  Copy,
  FoldVertical,
  Heading1,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Pilcrow,
  Scissors,
  Sparkles,
  Strikethrough,
  TextSelect,
  UnfoldVertical,
  type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import {
  blockKind,
  deleteMarker,
  enter,
  expandBox,
  indent,
  listItem,
  outdent,
  setBlock,
  softBreak,
  taskState,
  textEdit,
  toggleCancelled,
  toggleInline,
  toggleProgress,
  toggleTasks,
  type BlockKind,
  type InlineMark,
  type TaskState,
  type TextState,
} from '@/lib/markdown-edit'
import { LABEL, foldEnd } from '@/lib/markdown-fold'
import { lineHash, placeFolds, readFolds, writeFolds, type FoldedLine } from '@/lib/fold-memory'
import { previewLine } from '@/lib/markdown-preview'
import { cn } from '@/lib/utils'

export interface MarkdownEditorHandle {
  focus(): void
}

// A notes field that writes markdown and shows it as it reads: a bullet, a
// number or a checkbox you can tick in place of a list marker (a sub-item gets
// a ↳ from the item above), headings in size, **bold** and *italic* as such.
// It's CodeMirror underneath, holding the text exactly as typed, so what's
// saved, synced and read over MCP is plain markdown. A box is [ ] open, [x]
// done, [/] in progress or [-] cancelled, drawn like a task row's (in progress
// is a gold ring and dot, with a light lapping the ring). The keys come from src/lib/markdown-edit.ts: Tab
// and Shift+Tab indent, Enter carries a list on, Backspace takes a marker off,
// "[] " makes a checkbox, Cmd/Ctrl+Enter makes or ticks one,
// Cmd/Ctrl+Shift+Enter marks it in progress, Cmd/Ctrl+Alt+Enter cancels it,
// Cmd+B/I/E and Cmd+Shift+X are
// bold, italic, code and strikethrough. Escape, then Tab, moves focus on
// (CodeMirror's tab focus mode). A right-click opens the same as a menu.
//
// The editor is made once, so `placeholder`, `label`, `maxLength` and
// `foldKey` are read on mount. `value` is followed: a change from outside (the server's copy, a
// clear, an undo) goes in as one edit and starts the undo history over.
export function MarkdownEditor({
  ref,
  value,
  onChange,
  onBlur,
  onFocus,
  numberTicks = false,
  autoFocus = false,
  maxLength,
  placeholder,
  label,
  onAsk,
  foldKey,
  className,
}: {
  ref?: React.Ref<MarkdownEditorHandle>
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  onFocus?: () => void
  /**
   * A numbered item's number ticks it: tapped, "1. Call" becomes "1. [x] Call"
   * and its number a check, and a tick taken off goes back to the number.
   */
  numberTicks?: boolean
  /** Put the caret in it, at the end, ready to type. */
  autoFocus?: boolean
  maxLength?: number
  placeholder?: string
  label: string
  /**
   * Ask the assistant about the selected text: an item in the right-click
   * menu, and ⌘J while something is selected.
   */
  onAsk?: (selected: string) => void
  /**
   * Remember which lines are folded on this device under this key, so a
   * reload opens the note folded the way it was left (src/lib/fold-memory.ts).
   */
  foldKey?: string
  className?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<{ view: EditorView; history: Compartment; foldKey?: string } | null>(null)
  const handlers = useRef({ onChange, onBlur, onFocus, onAsk })
  const hint = useId()
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const pointer = useRef('mouse')

  useLayoutEffect(() => {
    handlers.current = { onChange, onBlur, onFocus, onAsk }
  })

  useImperativeHandle(ref, () => ({ focus: () => editor.current?.view.focus() }), [])

  useLayoutEffect(() => {
    const historySlot = new Compartment()
    let savedFolds = ''
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        selection: EditorSelection.cursor(value.length),
        extensions: [
          historySlot.of(history()),
          Prec.highest(keymap.of(foldKeys)),
          Prec.high(keymap.of(markdownKeys)),
          // With nothing selected, ⌘J falls through to the app: it opens the assistant.
          keymap.of([
            {
              key: 'Mod-j',
              run: (v) => {
                const ask = handlers.current.onAsk
                const text = selectedText(v)
                if (!ask || !text.trim()) return false
                ask(text)
                return true
              },
            },
          ]),
          keymap.of([...historyKeymap, ...standardKeymap]),
          EditorView.lineWrapping,
          placeholder ? placeholderText(placeholder) : [],
          EditorView.contentAttributes.of({
            'aria-label': label,
            'aria-describedby': hint,
            spellcheck: 'true',
            autocorrect: 'on',
            autocapitalize: 'sentences',
          }),
          maxLength === undefined ? [] : withinLength(maxLength),
          typeBeforeFolds,
          EditorView.inputHandler.of((v, from, to, text) => text === ' ' && from === to && run(v, expandBox)),
          // The press that opens the menu leaves the selection alone, so the menu
          // acts on it (`openMenu` moves the caret when it lands outside).
          EditorView.domEventHandlers({ mousedown: (e) => opensMenu(e) }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) {
              handlers.current.onChange(u.state.doc.toString())
            }
            if (u.focusChanged) (u.view.hasFocus ? handlers.current.onFocus : handlers.current.onBlur)?.()
            if (foldKey && u.startState.field(folds) !== u.state.field(folds)) {
              const now = foldedLines(u.state)
              const json = JSON.stringify(now)
              if (json !== savedFolds) {
                savedFolds = json
                writeFolds(foldKey, now)
              }
            }
          }),
          NumberTicks.of(numberTicks),
          folds,
          keepFolds,
          preview,
          theme,
        ],
      }),
    })
    editor.current = { view, history: historySlot, foldKey }
    // It opens folded as it was left, on the end of what's there, the latest lines.
    view.dispatch({ effects: [...restoreFolds(view.state, foldKey), EditorView.scrollIntoView(value.length, { y: 'end' })] })
    if (autoFocus) view.focus()
    return () => {
      view.destroy()
      editor.current = null
    }
  }, [])

  useEffect(() => {
    const current = editor.current
    if (!current) return
    const { view } = current
    const change = outsideChange(view.state, value, current.foldKey)
    if (!change) return
    view.dispatch(change)
    // Undo can't step back across text it didn't make.
    view.dispatch({ effects: current.history.reconfigure([]) })
    view.dispatch({ effects: current.history.reconfigure(history()) })
  }, [value])

  // The format menu, on a right-click with a mouse. Shift+right-click keeps
  // the browser's own (for spelling), and so does a long press on a touch
  // screen, where it's how text gets selected.
  function openMenu(e: React.MouseEvent) {
    const view = editor.current?.view
    if (!view || e.shiftKey || pointer.current === 'touch') return
    e.preventDefault()
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
    const { main } = view.state.selection
    // A click outside the selection moves the caret there, as it would anyway.
    if (pos !== null && (pos < main.from || pos > main.to)) view.dispatch({ selection: { anchor: pos } })
    const { from, to } = view.state.selection.main
    const line = view.state.doc.lineAt(from).text
    const box = listItem(line)?.box
    setMenu({
      x: e.clientX,
      y: e.clientY,
      kind: blockKind(line),
      task: box ? taskState(box) : null,
      selected: from < to,
      words: view.state.sliceDoc(from, to).trim() !== '',
      fold: foldStateAt(view.state, from),
    })
  }

  return (
    <>
      <div
        ref={host}
        className={cn('text-base leading-relaxed', className)}
        onPointerDown={(e) => (pointer.current = e.pointerType)}
        onContextMenu={openMenu}
      />
      <span id={hint} className="sr-only">
        Markdown. Tab indents and Shift+Tab outdents; to leave with Tab, press Escape first.
      </span>
      <EditorMenu
        menu={menu}
        ask={onAsk && (() => editor.current && onAsk(selectedText(editor.current.view)))}
        onClose={() => setMenu(null)}
        act={(command) => {
          const view = editor.current?.view
          if (view) command(view)
        }}
        refocus={() => editor.current?.view.focus()}
      />
    </>
  )
}

const selectedText = (view: EditorView) =>
  view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)

/** Where the menu opened, and what the line under the caret is. */
interface MenuAt {
  x: number
  y: number
  kind: BlockKind
  task: TaskState | null
  selected: boolean
  /** The selection has more than spaces in it. */
  words: boolean
  /** Whether the caret's line is folded, or could be. */
  fold: 'folded' | 'open' | null
}

const APPLE = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.userAgent)
const MOD = APPLE ? '⌘' : 'Ctrl+'
const SHIFT_MOD = APPLE ? '⇧⌘' : 'Ctrl+Shift+'
const ALT_MOD = APPLE ? '⌥⌘' : 'Ctrl+Alt+'
const ENTER = APPLE ? '↵' : 'Enter'

/**
 * A press that opens the format menu: a right-click, or on a Mac a
 * Control-click, which reaches the editor as a left click and would otherwise
 * drop the selection on the caret. Shift keeps the browser's own menu.
 */
const opensMenu = (e: MouseEvent) => !e.shiftKey && (e.button === 2 || (APPLE && e.ctrlKey && e.button === 0))

const INLINE_ITEMS: { mark: InlineMark; label: string; icon: LucideIcon; keys: string }[] = [
  { mark: 'strong', label: 'Bold', icon: Bold, keys: `${MOD}B` },
  { mark: 'em', label: 'Italic', icon: Italic, keys: `${MOD}I` },
  { mark: 'strike', label: 'Strikethrough', icon: Strikethrough, keys: `${SHIFT_MOD}X` },
  { mark: 'code', label: 'Code', icon: Code, keys: `${MOD}E` },
]

// Each with the markdown that makes it, which is also what to type for it.
const BLOCK_ITEMS: { kind: BlockKind; label: string; icon: LucideIcon; md: string }[] = [
  { kind: 'text', label: 'Text', icon: Pilcrow, md: '' },
  { kind: 'h1', label: 'Heading 1', icon: Heading1, md: '#' },
  { kind: 'h2', label: 'Heading 2', icon: Heading2, md: '##' },
  { kind: 'h3', label: 'Heading 3', icon: Heading3, md: '###' },
  { kind: 'bullet', label: 'Bulleted list', icon: List, md: '-' },
  { kind: 'number', label: 'Numbered list', icon: ListOrdered, md: '1.' },
  { kind: 'task', label: 'Checklist', icon: ListChecks, md: '[]' },
]

// The right-click menu, opened at the pointer: formatting, done, in progress
// and cancelled, "Turn into", indent, and the clipboard, since it stands in for the
// browser's own menu.
function EditorMenu({
  menu,
  ask,
  onClose,
  act,
  refocus,
}: {
  menu: MenuAt | null
  /** Ask the assistant about the selection, when the editor offers it. */
  ask?: () => void
  onClose: () => void
  act: (command: (view: EditorView) => void) => void
  refocus: () => void
}) {
  // Kept through the exit, so the closing menu doesn't jump.
  const [at, setAt] = useState(menu)
  if (menu && menu !== at) setAt(menu)
  // Asked about, the selection stays put and the caret stays in the chat:
  // back in the editor, the first key typed would replace what was selected.
  const asked = useRef(false)
  return (
    <DropdownMenu
      open={menu !== null}
      onOpenChange={(open) => !open && onClose()}
      onOpenChangeComplete={(open) => {
        if (open) return
        if (!asked.current) refocus()
        asked.current = false
      }}
    >
      <DropdownMenuContent
        anchor={at ? { x: at.x, y: at.y } : null}
        finalFocus="none"
        align="start"
        sideOffset={2}
        className="w-60"
      >
        {ask && (
          <>
            <DropdownMenuItem
              disabled={!menu?.words}
              onSelect={() => {
                asked.current = true
                ask()
              }}
            >
              <Sparkles />
              Ask assistant
              <DropdownMenuShortcut>{MOD}J</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {INLINE_ITEMS.map(({ mark, label, icon: Icon, keys }) => (
          <DropdownMenuItem key={mark} onSelect={() => act((v) => run(v, (s) => toggleInline(s, mark), true))}>
            <Icon />
            {label}
            <DropdownMenuShortcut>{keys}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => act((v) => run(v, toggleTasks, true))}>
          <CircleCheck />
          Done
          {menu?.task === 'done' ? (
            <Check className="ml-auto text-foreground" />
          ) : (
            <DropdownMenuShortcut>{`${MOD}${ENTER}`}</DropdownMenuShortcut>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => act((v) => run(v, toggleProgress, true))}>
          <CircleDot />
          In progress
          {menu?.task === 'progress' ? (
            <Check className="ml-auto text-foreground" />
          ) : (
            <DropdownMenuShortcut>{`${SHIFT_MOD}${ENTER}`}</DropdownMenuShortcut>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => act((v) => run(v, toggleCancelled, true))}>
          <CircleX />
          Cancelled
          {menu?.task === 'cancelled' ? (
            <Check className="ml-auto text-foreground" />
          ) : (
            <DropdownMenuShortcut>{`${ALT_MOD}${ENTER}`}</DropdownMenuShortcut>
          )}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Pilcrow />
            Turn into
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-52">
            {BLOCK_ITEMS.map(({ kind, label, icon: Icon, md }) => (
              <DropdownMenuItem key={kind} onSelect={() => act((v) => run(v, (s) => setBlock(s, kind), true))}>
                <Icon />
                {label}
                {menu?.kind === kind ? (
                  <Check className="ml-auto text-foreground" />
                ) : (
                  <DropdownMenuShortcut>{md}</DropdownMenuShortcut>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={() => act((v) => run(v, indent, true))}>
          <IndentIncrease />
          Indent
          <DropdownMenuShortcut>Tab</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => act((v) => run(v, outdent, true))}>
          <IndentDecrease />
          Outdent
          <DropdownMenuShortcut>{APPLE ? '⇧Tab' : 'Shift+Tab'}</DropdownMenuShortcut>
        </DropdownMenuItem>
        {menu?.fold && (
          <DropdownMenuItem
            onSelect={() => act((v) => foldCaretLine(v, menu.fold === 'folded' ? 'open' : 'folded'))}
          >
            {menu.fold === 'folded' ? <UnfoldVertical /> : <FoldVertical />}
            {menu.fold === 'folded' ? 'Expand' : 'Collapse'}
            <DropdownMenuShortcut>{menu.fold === 'folded' ? `${ALT_MOD}]` : `${ALT_MOD}[`}</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!menu?.selected}
          onSelect={() =>
            act((v) => {
              void navigator.clipboard.writeText(selectedText(v))
              v.dispatch(v.state.replaceSelection(''), { userEvent: 'delete.cut' })
            })
          }
        >
          <Scissors />
          Cut
          <DropdownMenuShortcut>{MOD}X</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!menu?.selected}
          onSelect={() => act((v) => void navigator.clipboard.writeText(selectedText(v)))}
        >
          <Copy />
          Copy
          <DropdownMenuShortcut>{MOD}C</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            act((v) => {
              navigator.clipboard.readText().then(
                (text) => v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true }),
                () => toast(`The browser didn't allow it. ${MOD}V pastes.`),
              )
            })
          }
        >
          <ClipboardPaste />
          Paste
          <DropdownMenuShortcut>{MOD}V</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => act((v) => selectAll(v))}>
          <TextSelect />
          Select all
          <DropdownMenuShortcut>{MOD}A</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A change that came in through `value`, not from typing. */
const External = Annotation.define<boolean>()

// Runs one of markdown-edit's edits on the editor, as a single change. One
// that works on whole lines (`own`) is its own undo step rather than part of
// the typing around it.
function run(view: EditorView, edit: (s: TextState) => TextState | null, own = false): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const before = state.doc.toString()
  const next = edit({ value: before, start: from, end: to })
  if (!next) return false
  const { start, end, text } = textEdit(before, next.value)
  view.dispatch({
    changes: { from: start, to: end, insert: text },
    selection: EditorSelection.range(next.start, next.end),
    scrollIntoView: true,
    userEvent: 'input',
    annotations: own ? isolateHistory.of('full') : [],
  })
  return true
}

const inline = (mark: InlineMark) => (v: EditorView) => run(v, (s) => toggleInline(s, mark), true)

const markdownKeys = [
  { key: 'Mod-b', run: inline('strong') },
  { key: 'Mod-i', run: inline('em') },
  { key: 'Mod-Shift-x', run: inline('strike') },
  { key: 'Mod-e', run: inline('code') },
  { key: 'Enter', run: (v: EditorView) => run(v, enter) || insertNewline(v) },
  { key: 'Shift-Enter', run: (v: EditorView) => run(v, softBreak) || insertNewline(v) },
  { key: 'Mod-Enter', run: (v: EditorView) => run(v, toggleTasks, true) },
  { key: 'Mod-Shift-Enter', run: (v: EditorView) => run(v, toggleProgress, true) },
  { key: 'Mod-Alt-Enter', run: (v: EditorView) => run(v, toggleCancelled, true) },
  { key: 'Tab', run: (v: EditorView) => run(v, indent, true), shift: (v: EditorView) => run(v, outdent, true) },
  { key: 'Backspace', run: (v: EditorView) => run(v, deleteMarker) },
]

// Nothing past maxLength, from typing or a paste; the server would refuse it. A
// paste that goes nowhere says so: typing at the limit shows for itself.
function withinLength(max: number) {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.newDoc.length <= max || tr.newDoc.length <= tr.startState.doc.length) return tr
    if (tr.isUserEvent('input.paste')) {
      queueMicrotask(() => toast(`That won't fit: the pad holds ${max.toLocaleString()} characters.`, { id: 'pad-limit' }))
    }
    return []
  })
}

// Ticks the checkbox on the line at `pos` (one in progress too), or clears it.
// A cancelled one reopens, as a task row's does.
function toggleBox(view: EditorView, pos: number) {
  const line = view.state.doc.lineAt(pos)
  const item = listItem(line.text)
  if (!item?.box) return
  const at = line.from + item.boxAt + 1
  const state = taskState(item.box)
  view.dispatch({
    changes: { from: at, to: at + 1, insert: state === 'done' || state === 'cancelled' ? ' ' : 'x' },
    userEvent: 'input',
    annotations: isolateHistory.of('full'),
  })
}

// A numbered item's tick, for an editor with numberTicks: "1. Call" takes a
// "[x] " box, a done or cancelled one loses its box and is a number again, and
// one in progress is ticked done.
function toggleNumber(view: EditorView, pos: number) {
  const line = view.state.doc.lineAt(pos)
  const item = listItem(line.text)
  if (!item || item.number === null) return
  const state = item.box ? taskState(item.box) : null
  const changes =
    state === null
      ? { from: line.from + item.textAt, insert: '[x] ' }
      : state === 'done' || state === 'cancelled'
        ? { from: line.from + item.boxAt, to: line.from + item.textAt }
        : { from: line.from + item.boxAt + 1, to: line.from + item.boxAt + 2, insert: 'x' }
  view.dispatch({ changes, userEvent: 'input', annotations: isolateHistory.of('full') })
}

// Whether numbers tick (MarkdownEditor's numberTicks).
const NumberTicks = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

// ---------------------------------------------------------------------------
// Folding: a heading, a label or a list item with something under it can hide
// it (src/lib/markdown-fold.ts says what). The chevron shows on hover, or on a
// touch screen on the line with the caret, and a folded line ends in a "…"
// that opens it again. The text is never touched. With a `foldKey`, which
// lines are folded is kept on the device and put back when the text loads.

/** Fold or unfold the line starting at this position. */
const toggleFold = StateEffect.define<number>({ map: (pos, mapping) => mapping.mapPos(pos) })

/** Fold exactly these lines (1-based numbers in the new text), opening the rest. */
const setFolds = StateEffect.define<readonly number[]>()

// The remembered folds for `key`, placed in `state`'s text, as an effect.
function restoreFolds(state: EditorState, key: string | undefined): StateEffect<readonly number[]>[] {
  if (!key) return []
  const saved = readFolds(key)
  if (saved.length === 0) return []
  const { doc } = state
  return [setFolds.of(placeFolds(saved, (n) => doc.line(n).text, doc.lines))]
}

/**
 * The text swapped for `value` from outside (the server's copy, another device,
 * the assistant), folded as it was. A fold stays on its line even when that
 * line's own text changed (a box ticked, a word fixed), which its remembered
 * hash alone can't find, and the remembered ones go back on too. Null when
 * nothing changed.
 */
export function outsideChange(state: EditorState, value: string, foldKey?: string): TransactionSpec | null {
  const before = state.doc.toString()
  if (before === value) return null
  const { start, end, text } = textEdit(before, value)
  const changes = state.changes({ from: start, to: end, insert: text })
  const next = state.update({ changes }).state
  const lines = new Set<number>()
  state.field(folds).between(0, state.doc.length, (from) => {
    // Its "…" sits at the end of its line. Gone with the line, it goes too.
    const at = changes.mapPos(from, -1, MapMode.TrackDel)
    if (at !== null) lines.add(next.doc.lineAt(at).number)
  })
  for (const e of restoreFolds(next, foldKey)) for (const n of e.value) lines.add(n)
  return {
    changes,
    effects: setFolds.of([...lines]),
    annotations: [External.of(true), Transaction.addToHistory.of(false)],
  }
}

/** The folding on its own, for tests: the field, how to fold lines, and which are. */
export const foldingForTests = {
  extension: () => [NumberTicks.of(false), folds],
  fold: (lines: readonly number[]) => setFolds.of(lines),
  folded: (state: EditorState) => foldedLines(state).map((f) => f.line),
}

// The folded lines, as fold-memory keeps them.
function foldedLines(state: EditorState): FoldedLine[] {
  const out: FoldedLine[] = []
  state.field(folds).between(0, state.doc.length, (from) => {
    const line = state.doc.lineAt(from)
    out.push({ line: line.number, hash: lineHash(line.text) })
  })
  return out
}

// What `line` would hide: from the end of its own text to the end of the last
// line under it, so the line itself stays and the "…" sits at its end.
function foldRange(state: EditorState, line: Line): { from: number; to: number } | null {
  const { doc } = state
  const end = foldEnd((n) => doc.line(n).text, doc.lines, line.number, state.facet(NumberTicks))
  return end === null ? null : { from: line.to, to: doc.line(end).to }
}

class FoldedMark extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-md-folded'
    el.setAttribute('role', 'button')
    el.setAttribute('aria-label', 'Show hidden lines')
    el.textContent = '…'
    return el
  }
  ignoreEvent() {
    return false
  }
}

const foldedMark = Decoration.replace({ widget: new FoldedMark() })

const folds = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes)
    const { state } = tr
    // A fold stays while it still covers exactly what its line heads. One
    // whose line was split or emptied, or whose section an edit reached
    // (typing after the "…", a line joined onto the hidden ones), opens.
    if (tr.docChanged) {
      value = value.update({
        filter: (from, to) => {
          const line = state.doc.lineAt(from)
          return from === line.to && foldRange(state, line)?.to === to
        },
      })
    }
    for (const e of tr.effects) {
      if (e.is(setFolds)) {
        const heads = state.selection.ranges.map((r) => r.head)
        const ranges = e.value.flatMap((n) => {
          const range = n >= 1 && n <= state.doc.lines ? foldRange(state, state.doc.line(n)) : null
          // The caret never hides, here either.
          if (!range || heads.some((h) => h > range.from && h < range.to)) return []
          return [foldedMark.range(range.from, range.to)]
        })
        value = Decoration.set(ranges, true)
        continue
      }
      if (!e.is(toggleFold)) continue
      const line = state.doc.lineAt(e.value)
      let open = false
      value.between(line.to, line.to, (from) => {
        if (from === line.to) open = true
      })
      if (open) {
        value = value.update({ filter: (from) => from !== line.to })
      } else {
        const range = foldRange(state, line)
        if (range) value = value.update({ add: [foldedMark.range(range.from, range.to)] })
      }
    }
    // The caret never hides: an undo or a select-all that lands inside opens it.
    if (tr.selection) {
      const { ranges } = state.selection
      value = value.update({ filter: (from, to) => !ranges.some((r) => r.head > from && r.head < to) })
    }
    return value
  },
  provide: (field) => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
})

// Where the folded line ends for a place just after its "…" (a fold's end is
// on its last hidden line), so the caret there counts as on the folded line.
function foldHeadAt(state: EditorState, pos: number): number {
  let head = pos
  state.field(folds).between(pos, pos, (from, to) => {
    if (to === pos) head = from
  })
  return head
}

// A delete from the caret that would take a whole folded section with it
// (Backspace after the "…", Delete before it, a word or a line at a time,
// since the fold is one atom) opens the fold instead. A selection is still
// deleted as selected.
const keepFolds = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('delete') || !tr.startState.selection.main.empty) return tr
  let head = -1
  tr.startState.field(folds).between(0, tr.startState.doc.length, (from, to) => {
    tr.changes.iterChangedRanges((a, b) => {
      // A fold inside another opens with it: the outer one is what was seen.
      if (a <= from && b >= to && (head < 0 || from < head)) head = from
    })
  })
  return head < 0 ? tr : { effects: toggleFold.of(head) }
})

// Typing just after a "…" would land on the last hidden line: it goes on the
// folded line's end, where the caret is drawn.
const typeBeforeFolds = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to) return false
  const head = foldHeadAt(view.state, from)
  if (head === from) return false
  view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, userEvent: 'input.type' })
  return true
})

/** Whether the line at `pos` is folded, or could be. */
function foldStateAt(state: EditorState, pos: number): 'folded' | 'open' | null {
  const line = state.doc.lineAt(foldHeadAt(state, pos))
  let folded = false
  state.field(folds).between(line.to, line.to, (from) => {
    if (from === line.to) folded = true
  })
  return folded ? 'folded' : foldRange(state, line) ? 'open' : null
}

// Folds or unfolds the caret's line, the keyboard's way to the chevron.
function foldCaretLine(view: EditorView, want: 'folded' | 'open'): boolean {
  const pos = view.state.selection.main.head
  const now = foldStateAt(view.state, pos)
  if (!now || now === want) return now !== null
  view.dispatch({ effects: toggleFold.of(foldHeadAt(view.state, pos)) })
  return true
}

const foldKeys = [
  { key: 'Mod-Alt-[', run: (v: EditorView) => foldCaretLine(v, 'folded') },
  { key: 'Mod-Alt-]', run: (v: EditorView) => foldCaretLine(v, 'open') },
]

// Lucide's chevron-right, turned down while the line is open.
const CHEVRON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>'

class FoldToggle extends WidgetType {
  constructor(
    readonly folded: boolean,
    readonly item: boolean,
  ) {
    super()
  }
  eq(other: FoldToggle) {
    return other.folded === this.folded && other.item === this.item
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-md-fold'
    el.setAttribute('role', 'button')
    if (this.item) el.dataset.item = ''
    el.innerHTML = CHEVRON
    this.paint(el)
    return el
  }
  // Kept, so the chevron turns rather than jumps.
  updateDOM(el: HTMLElement) {
    if ('item' in el.dataset !== this.item) return false
    this.paint(el)
    return true
  }
  paint(el: HTMLElement) {
    el.setAttribute('aria-expanded', String(!this.folded))
    el.setAttribute('aria-label', this.folded ? 'Expand section' : 'Collapse section')
  }
  ignoreEvent() {
    return false
  }
}

// ---------------------------------------------------------------------------
// The preview: what each line looks like.

// A sub-item's ↳, from under the marker of the item above to its own: down
// from x 3, a wide quarter-circle into y 14, and a small head at x 13. It's
// drawn inside the sub-item's marker, out to the left over the indentation, so
// it takes no room.
const ARROW =
  '<svg class="cm-md-arrow" width="16" height="18" viewBox="0 0 16 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 1v4a9 9 0 0 0 9 9h1"/><path d="m10.5 11.5 2.5 2.5-2.5 2.5"/></svg>'

function markerElement(cls: string, nested: boolean): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = `cm-md-marker ${cls}`
  if (nested) el.innerHTML = ARROW
  return el
}

class Bullet extends WidgetType {
  constructor(
    readonly depth: number,
    readonly nested: boolean,
  ) {
    super()
  }
  eq(other: Bullet) {
    return other.depth === this.depth && other.nested === this.nested
  }
  toDOM() {
    const el = markerElement('cm-md-bullet', this.nested)
    el.dataset.depth = String(this.depth % 3)
    el.setAttribute('aria-hidden', 'true')
    return el
  }
  ignoreEvent() {
    return false
  }
}

class ListNumber extends WidgetType {
  constructor(
    readonly label: string,
    readonly nested: boolean,
  ) {
    super()
  }
  eq(other: ListNumber) {
    return other.label === this.label && other.nested === this.nested
  }
  toDOM() {
    const el = markerElement('cm-md-number', this.nested)
    el.append(this.label)
    return el
  }
  ignoreEvent() {
    return false
  }
}

// Lucide's check, whose stroke spans y 4.25 to 18.75 of its 24: the viewBox
// starts half a unit up so it sits dead centre in the circle.
const CHECK_ICON =
  '<svg class="cm-md-tick" viewBox="0 -0.5 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'

// Lucide's x, for a cancelled box: closed, but never read as done.
const X_ICON =
  '<svg class="cm-md-x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>'

// In progress is a checkbox's mixed state: not done, not untouched. Cancelled
// isn't done either, and its label says what a tap does.
const ARIA_CHECKED: Record<TaskState, string> = { open: 'false', progress: 'mixed', done: 'true', cancelled: 'false' }

function paintBox(el: HTMLElement, state: TaskState) {
  el.dataset.state = state
  el.setAttribute('aria-label', state === 'cancelled' ? 'Reopen cancelled task' : 'Done')
  el.setAttribute('aria-checked', ARIA_CHECKED[state])
}

// One lap of the light round a box in progress. Each light starts as far into
// its lap as the page clock is, so every box on the pad laps in step, and one
// that's marked later or drawn again joins in where the others are.
const LAP_MS = 2000

function syncLap(el: HTMLElement) {
  el.style.setProperty('--md-lap-at', `${-Math.round(performance.now() % LAP_MS)}ms`)
}

class Checkbox extends WidgetType {
  constructor(
    readonly state: TaskState,
    readonly nested: boolean,
  ) {
    super()
  }
  eq(other: Checkbox) {
    return other.state === this.state && other.nested === this.nested
  }
  toDOM() {
    const el = markerElement('cm-md-check', this.nested)
    el.setAttribute('role', 'checkbox')
    paintBox(el, this.state)
    el.insertAdjacentHTML('beforeend', `<span class="cm-md-box"><span class="cm-md-dot"></span>${CHECK_ICON}${X_ICON}</span>`)
    if (this.state === 'progress') syncLap(el)
    return el
  }
  // Ticking one keeps its element, so the fill and the check animate in. One
  // that gains or loses its ↳ is drawn again.
  updateDOM(el: HTMLElement) {
    if (!!el.querySelector('.cm-md-arrow') !== this.nested) return false
    paintBox(el, this.state)
    if (this.state === 'progress') syncLap(el)
    return true
  }
  ignoreEvent() {
    return false
  }
}

// A number that ticks its item: the number while it's open (gold in progress),
// a check once it's done, an ✕ when it's cancelled.
class TickNumber extends WidgetType {
  constructor(
    readonly label: string,
    readonly state: TaskState,
    readonly nested: boolean,
  ) {
    super()
  }
  eq(other: TickNumber) {
    return other.label === this.label && other.state === this.state && other.nested === this.nested
  }
  toDOM() {
    const el = markerElement('cm-md-number cm-md-numtick', this.nested)
    el.setAttribute('role', 'checkbox')
    el.dataset.state = this.state
    el.setAttribute('aria-label', this.state === 'cancelled' ? 'Reopen cancelled task' : 'Done')
    el.setAttribute('aria-checked', ARIA_CHECKED[this.state])
    if (this.state === 'done') el.insertAdjacentHTML('beforeend', CHECK_ICON.replace('cm-md-tick', 'cm-md-numicon'))
    else if (this.state === 'cancelled') el.insertAdjacentHTML('beforeend', X_ICON.replace('cm-md-x', 'cm-md-numicon'))
    else el.append(this.label)
    return el
  }
  ignoreEvent() {
    return false
  }
}

const hidden = Decoration.replace({})

function build(view: EditorView): { decorations: DecorationSet; atoms: DecorationSet } {
  const { state } = view
  const { main } = state.selection
  // The line being edited shows its markup; others show what it means.
  const first = view.hasFocus ? state.doc.lineAt(foldHeadAt(state, main.from)).number : -1
  const last = view.hasFocus ? state.doc.lineAt(foldHeadAt(state, main.to)).number : -1
  const decorations: Range<Decoration>[] = []
  const atoms: Range<Decoration>[] = []
  const replace = (from: number, to: number, deco: Decoration = hidden) => {
    if (to <= from) return
    decorations.push(deco.range(from, to))
    atoms.push(deco.range(from, to))
  }
  const mark = (from: number, to: number, cls: string) => {
    if (to > from) decorations.push(Decoration.mark({ class: cls }).range(from, to))
  }
  const folded = new Set<number>()
  state.field(folds).between(0, state.doc.length, (from) => {
    folded.add(from)
  })
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos)
      pos = line.to + 1
      // A range that starts after a fold starts on its last hidden line.
      if (line.from < from) continue
      const p = previewLine(line.text)
      const editing = line.number >= first && line.number <= last
      const at = (offset: number) => line.from + offset
      if (folded.has(line.to) || foldRange(state, line)) {
        decorations.push(
          Decoration.widget({ widget: new FoldToggle(folded.has(line.to), !!p.marker), side: -1 }).range(line.from),
        )
        if (editing) decorations.push(Decoration.line({ class: 'cm-md-here' }).range(line.from))
      }
      if (p.marker) {
        // The marker hangs in the padding, so a long item wraps under its text.
        decorations.push(
          Decoration.line({
            attributes: { style: `padding-left: calc(${p.level + 1} * var(--md-step))` },
          }).range(line.from),
        )
        const nested = p.level > 0
        const numbered = state.facet(NumberTicks) ? listItem(line.text) : null
        const widget =
          numbered && numbered.number !== null
            ? new TickNumber(`${numbered.number}${numbered.delimiter}`, p.marker.state ?? 'open', nested)
            : p.marker.kind === 'task'
            ? new Checkbox(p.marker.state ?? 'open', nested)
            : p.marker.kind === 'number'
              ? new ListNumber(p.marker.label, nested)
              : new Bullet(Math.floor(p.level), nested)
        replace(line.from, at(p.marker.to), Decoration.replace({ widget }))
        if (p.marker.state === 'done' || p.marker.state === 'cancelled') mark(at(p.marker.to), line.to, 'cm-md-done')
      } else if (p.indent) {
        decorations.push(
          Decoration.line({
            // A line of only whitespace has nothing left once it's hidden.
            class: p.indent === line.length ? 'cm-md-blank' : undefined,
            attributes: { style: `padding-left: calc(${p.level} * var(--md-step))` },
          }).range(line.from),
        )
        replace(line.from, at(p.indent))
      } else if (state.facet(NumberTicks) && LABEL.test(line.text)) {
        // A notebook's "Acme:", the name over the list under it.
        decorations.push(Decoration.line({ class: 'cm-md-label' }).range(line.from))
      } else if (p.heading) {
        decorations.push(Decoration.line({ class: `cm-md-h${Math.min(p.heading.level, 3)}` }).range(line.from))
        if (editing) mark(line.from, at(p.heading.to), 'cm-md-syntax')
        else replace(line.from, at(p.heading.to))
      }
      for (const m of p.marks) mark(at(m.from), at(m.to), `cm-md-${m.style}`)
      for (const s of p.syntax) {
        if (editing) mark(at(s.from), at(s.to), 'cm-md-syntax')
        else replace(at(s.from), at(s.to))
      }
    }
  }
  return { decorations: Decoration.set(decorations, true), atoms: Decoration.set(atoms, true) }
}

const preview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    atoms: DecorationSet
    constructor(view: EditorView) {
      ;({ decorations: this.decorations, atoms: this.atoms } = build(view))
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        u.focusChanged ||
        u.startState.field(folds) !== u.state.field(folds)
      ) {
        ;({ decorations: this.decorations, atoms: this.atoms } = build(u.view))
      }
    }
  },
  {
    decorations: (p) => p.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atoms ?? Decoration.none),
    eventHandlers: {
      // A tap on a checkbox ticks it without moving the caret or, on a phone,
      // bringing the keyboard up. Only a plain click: a right-click (Ctrl+click
      // on a Mac) is for the menu.
      // The fold chevron and "…" act on click, so a screen reader's click
      // works too; the press only keeps the caret where it is.
      click(e, view) {
        const fold = (e.target as Element).closest('.cm-md-fold, .cm-md-folded')
        if (!fold || e.button !== 0 || e.ctrlKey) return false
        view.dispatch({ effects: toggleFold.of(view.posAtDOM(fold)) })
        return true
      },
      mousedown(e, view) {
        if ((e.target as Element).closest('.cm-md-fold, .cm-md-folded') && e.button === 0 && !e.ctrlKey) {
          e.preventDefault()
          return true
        }
        const number = (e.target as Element).closest('.cm-md-numtick')
        if (number && e.button === 0 && !e.ctrlKey) {
          e.preventDefault()
          toggleNumber(view, view.posAtDOM(number))
          return true
        }
        const box = (e.target as Element).closest('.cm-md-check')
        if (!box || e.button !== 0 || e.ctrlKey) return false
        e.preventDefault()
        toggleBox(view, view.posAtDOM(box))
        return true
      },
    },
  },
)

const theme = EditorView.theme({
  '&': { height: '100%', '--md-step': '1.625em' },
  '&.cm-focused': { outline: 'none' },
  // --md-fold is room for the fold chevron left of the text, taken out of
  // whatever's beside the editor so the text doesn't move: the Notebook sets
  // it, while the scratchpad's --md-px already leaves the room.
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'inherit',
    overflowX: 'hidden',
    marginLeft: 'calc(-1 * var(--md-fold, 0px))',
  },
  '.cm-content': {
    padding: '0 var(--md-px, 0px) var(--md-pb, 0px) calc(var(--md-px, 0px) + var(--md-fold, 0px))',
    caretColor: 'var(--foreground)',
  },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
  // Inline, not CodeMirror's inline-block: the caret beside it takes the
  // block's height, so a placeholder that wraps made it two lines tall.
  '.cm-placeholder': { display: 'inline', color: 'var(--muted-foreground)' },
  '.cm-md-h1': { fontSize: '1.5em', fontWeight: '650', lineHeight: '1.3', paddingTop: '0.4em' },
  '.cm-md-h2': { fontSize: '1.25em', fontWeight: '650', lineHeight: '1.35', paddingTop: '0.35em' },
  '.cm-md-h3': { fontSize: '1.05em', fontWeight: '650', paddingTop: '0.25em' },
  '.cm-md-syntax': { color: 'var(--muted-foreground)' },
  '.cm-md-strong': { fontWeight: '650' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strike': { textDecoration: 'line-through' },
  '.cm-md-code': {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.875em',
    backgroundColor: 'var(--muted)',
    borderRadius: '0.3em',
    padding: '0.1em 0.3em',
  },
  '.cm-md-done': {
    color: 'var(--muted-foreground)',
    textDecorationLine: 'line-through',
    textDecorationColor: 'color-mix(in oklch, var(--muted-foreground) 60%, transparent)',
  },
  // A marker takes one step of width, the same as a level of indentation, so
  // a nested item's marker sits under its parent's text. Out of flow, one step
  // back from where the text starts: inline, it left a long URL no room on its
  // line, and the URL dropped to the next one, away from its marker.
  // CodeMirror's buffer beside the marker is out of flow for the same reason: in
  // flow it's still somewhere for a line to break. The zero-width character holds
  // open an item with no text yet, and gives the caret a line to sit on.
  // On an item with no text the caret is drawn beside the buffer, whose top is
  // the line's: moved down by the half-leading, it stands where the text's would.
  '.cm-widgetBuffer': { position: 'absolute', marginTop: 'calc((1lh - 1.3em) / 2)' },
  // A line of only whitespace, hidden, would fold to nothing, and its caret
  // would stand over the top of the next line: the same character holds it open.
  '.cm-line:has(> .cm-md-marker)::after, .cm-md-blank::after': { content: '"\\200b"' },
  '.cm-md-marker': {
    position: 'absolute',
    display: 'inline-flex',
    alignItems: 'center',
    width: 'var(--md-step)',
    height: '1lh',
    marginLeft: 'calc(-1 * var(--md-step))',
    userSelect: 'none',
  },
  // A step back is the parent's marker, whose glyph is 18px wide: the corner
  // (x 3 of the arrow) goes under its middle, 9px in, and the arrow (y 14)
  // along this line's middle.
  '.cm-md-arrow': {
    position: 'absolute',
    left: 'calc(6px - var(--md-step))',
    top: 'calc(50% - 14px)',
    color: 'color-mix(in oklch, var(--muted-foreground) 60%, transparent)',
    pointerEvents: 'none',
    transition: 'opacity 0.15s',
  },
  // The fold chevron, just left of the marker (or the heading's text), in the
  // task row's sub-task chevron colours. Hidden until the line is hovered, and
  // out of the way of a tap until then. It comes on at once and fades out.
  '.cm-md-fold': {
    position: 'absolute',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '1rem',
    height: '1lh',
    marginLeft: '-1rem',
    color: 'color-mix(in oklch, var(--muted-foreground) 60%, transparent)',
    cursor: 'pointer',
    userSelect: 'none',
    opacity: '0',
    pointerEvents: 'none',
    transition: 'opacity 0.15s ease-out, color 0.15s ease-out',
  },
  '.cm-md-fold[data-item]': { marginLeft: 'calc(-1 * (var(--md-step) + 1rem))' },
  '.cm-md-fold:active, .cm-md-folded:active': { color: 'var(--foreground)' },
  '.cm-md-fold svg': {
    width: '16px',
    height: '16px',
    transform: 'rotate(90deg)',
    transition: 'transform 0.15s var(--ease-out-quint, cubic-bezier(0.22, 1, 0.36, 1))',
  },
  '.cm-md-fold[aria-expanded="false"] svg': { transform: 'none' },
  // On a touch screen there's no hover: the line with the caret shows it, with
  // a finger-sized target.
  '@media (hover: none)': {
    '.cm-md-here > .cm-md-fold': { opacity: '1', pointerEvents: 'auto', transitionDuration: '0s' },
    '.cm-md-fold::after': { content: '""', position: 'absolute', inset: '-0.5rem -0.6875rem' },
    '.cm-md-folded': { position: 'relative' },
    '.cm-md-folded::after': { content: '""', position: 'absolute', inset: '-0.5rem' },
    '.cm-md-here:has(> .cm-md-fold) > .cm-md-marker .cm-md-arrow': { opacity: '0', transitionDuration: '0s' },
  },
  // Where a folded line's hidden part was: tap it to open the line again.
  '.cm-md-folded': {
    display: 'inline-flex',
    alignItems: 'center',
    height: '1.25rem',
    marginLeft: '0.375rem',
    padding: '0 0.4rem',
    borderRadius: '9999px',
    backgroundColor: 'var(--muted)',
    color: 'var(--muted-foreground)',
    fontSize: '0.8125rem',
    fontWeight: '400',
    lineHeight: '1',
    verticalAlign: 'middle',
    cursor: 'pointer',
    userSelect: 'none',
    transition: 'color 0.15s ease-out',
  },
  '.cm-md-bullet::before': {
    content: '""',
    width: '0.375em',
    height: '0.375em',
    marginLeft: '0.375em',
    borderRadius: '9999px',
    backgroundColor: 'color-mix(in oklch, var(--foreground) 55%, transparent)',
  },
  '.cm-md-bullet[data-depth="1"]::before': {
    backgroundColor: 'transparent',
    boxShadow: 'inset 0 0 0 1.5px color-mix(in oklch, var(--foreground) 55%, transparent)',
  },
  '.cm-md-bullet[data-depth="2"]::before': { width: '0.3125em', height: '0.3125em', borderRadius: '1px' },
  // Numbers line up on their right, so 9 and 10 keep their text in one column.
  '.cm-md-number': {
    justifyContent: 'flex-end',
    paddingRight: '0.5em',
    color: 'var(--muted-foreground)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-md-numtick': { cursor: 'pointer' },
  '.cm-md-label': { fontWeight: '650' },
  '.cm-md-label:not(:first-child)': { paddingTop: '1.25em' },
  '.cm-md-numtick[data-state="progress"]': { color: 'var(--in-progress)' },
  '.cm-md-numicon': { width: '1em', height: '1em', strokeWidth: '2.5' },
  '.cm-md-numtick[data-state="done"]': { color: 'var(--foreground)' },
  // The app's round checkbox (TaskCheckbox), at the checklist's 18px. Whole
  // pixels, so the 12px check has exactly 1px either side inside the border.
  '.cm-md-check': { cursor: 'pointer' },
  '.cm-md-box': {
    position: 'relative',
    display: 'flex',
    flexShrink: '0',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    width: '18px',
    height: '18px',
    borderRadius: '9999px',
    border: '2px solid color-mix(in oklch, var(--muted-foreground) 40%, transparent)',
    color: 'var(--background)',
    transition: 'background-color 0.2s, border-color 0.2s',
  },
  // Only where a pointer hovers: a tap leaves :hover stuck on, and an unticked
  // box would keep its dark ring until the next tap.
  '@media (hover: hover)': {
    '.cm-md-fold': { pointerEvents: 'auto' },
    '.cm-line:hover > .cm-md-fold': { opacity: '1', transitionDuration: '0s' },
    '.cm-md-fold:hover, .cm-md-folded:hover': { color: 'var(--foreground)', transitionDuration: '0s' },
    // The chevron sits where a sub-item's ↳ is drawn, so the ↳ steps aside.
    '.cm-line:hover:has(> .cm-md-fold) > .cm-md-marker .cm-md-arrow': { opacity: '0', transitionDuration: '0s' },
    '.cm-md-numtick:hover': { color: 'var(--foreground)' },
    '.cm-md-check[data-state="open"]:hover .cm-md-box': {
      borderColor: 'color-mix(in oklch, var(--foreground) 70%, transparent)',
    },
  },
  '.cm-md-check[aria-checked="true"] .cm-md-box': { backgroundColor: 'var(--foreground)', borderColor: 'transparent' },
  // Cancelled, like a task row's: a muted fill with an ✕.
  '.cm-md-check[data-state="cancelled"] .cm-md-box': {
    backgroundColor: 'color-mix(in oklch, var(--muted-foreground) 40%, transparent)',
    borderColor: 'transparent',
  },
  // In progress, like a task row's: a gold ring with a still gold dot, 8px in
  // the 14px inside the border, so 3px all round. It's live the way the row's
  // border is: the ring dims and a light laps it, a conic gradient with a
  // fading tail masked down to the 2px band over the border. Reduced motion
  // drops the light and keeps the full gold ring.
  '.cm-md-check[aria-checked="mixed"] .cm-md-box': {
    borderColor: 'color-mix(in oklch, var(--in-progress) 35%, transparent)',
  },
  '.cm-md-check[aria-checked="mixed"] .cm-md-box::before': {
    content: '""',
    position: 'absolute',
    inset: '-2px',
    borderRadius: '9999px',
    background: 'conic-gradient(transparent 0 55%, var(--in-progress))',
    WebkitMask: 'radial-gradient(closest-side, transparent calc(100% - 2.25px), #000 calc(100% - 1.75px))',
    mask: 'radial-gradient(closest-side, transparent calc(100% - 2.25px), #000 calc(100% - 1.75px))',
    animation: `cm-md-lap ${LAP_MS}ms linear var(--md-lap-at, 0ms) infinite, cm-md-light-in 0.2s ease-out`,
  },
  '@keyframes cm-md-lap': { to: { transform: 'rotate(1turn)' } },
  '@keyframes cm-md-light-in': { from: { opacity: '0' } },
  '@media (prefers-reduced-motion: reduce)': {
    '.cm-md-check[aria-checked="mixed"] .cm-md-box': { borderColor: 'var(--in-progress)' },
    '.cm-md-check[aria-checked="mixed"] .cm-md-box::before': { display: 'none' },
    '.cm-md-fold svg': { transition: 'none' },
  },
  '.cm-md-dot': {
    position: 'absolute',
    inset: '0',
    margin: 'auto',
    width: '8px',
    height: '8px',
    borderRadius: '9999px',
    backgroundColor: 'var(--in-progress)',
    transform: 'scale(0)',
    transition: 'transform 0.2s',
  },
  '.cm-md-check[aria-checked="mixed"] .cm-md-dot': { transform: 'scale(1)' },
  '.cm-md-box svg': {
    display: 'block',
    width: '12px',
    height: '12px',
    opacity: '0',
    transform: 'scale(0.5)',
    transition: 'opacity 0.2s, transform 0.2s',
  },
  '.cm-md-box .cm-md-x': { position: 'absolute', inset: '0', margin: 'auto' },
  '.cm-md-check[aria-checked="true"] .cm-md-tick, .cm-md-check[data-state="cancelled"] .cm-md-x': {
    opacity: '1',
    transform: 'scale(1)',
  },
})
