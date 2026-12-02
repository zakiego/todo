import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  ListPlus,
  Minus,
  Pencil,
  Plus,
  Scan,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { MINDMAP_DEPTH_MAX, MINDMAP_NODES_MAX, MINDMAP_TEXT_MAX, MINDMAP_TITLE_MAX, PROJECT_COLORS } from '@/lib/constants'
import { edgePath, layoutMindmap, neighbour, type Direction, type Layout, type Size } from '@/lib/mindmap-layout'
import {
  countNodes,
  findNode,
  insertNode,
  newNodeId,
  removeNode,
  ROOT_ID,
  serializeDoc,
  shiftNode,
  tidyText,
  UNTITLED_MAP,
  updateNode,
  type MindmapDoc,
} from '@/lib/mindmap-tree'
import { cn } from '@/lib/utils'
import { MIN_ZOOM, usePanZoom } from './usePanZoom'

// The map itself: the title in the centre, its branches fanning out to both
// sides, each first-level branch in its own colour. Tap or click an idea to
// pick it and again to write in it; the bar at the bottom (or the keys a
// mindmap app uses: Tab, Enter, F2, Delete, the arrows) adds, edits, folds and
// removes. Drag the canvas to move about, pinch or ⌘-scroll to zoom.
//
// Ideas are laid out from their measured sizes (lib/mindmap-layout.ts): each
// render reads every idea's box and lays out again if one changed, before the
// frame is painted.

const BRANCH_COLORS = ['blue', 'rose', 'emerald', 'amber', 'violet', 'cyan', 'orange', 'lime'].map(
  (k) => PROJECT_COLORS[k].dot,
)
const branchColor = (branch: number) => (branch < 0 ? 'var(--foreground)' : BRANCH_COLORS[branch % BRANCH_COLORS.length])

/** Before an idea's been measured. */
const GUESS: Size = { w: 96, h: 34 }
const GUESS_ROOT: Size = { w: 120, h: 44 }
/** Room left round the map when it's fitted to the frame. */
const FIT_PAD = 40
/** The smallest the first look draws a map. */
const READABLE_ZOOM = 0.8
const HISTORY_MAX = 100

const nodeDomId = (id: string) => `mm-node-${id}`
const HINT_ID = 'mm-keys-hint'

interface Editing {
  id: string
  draft: string
  /** Just added: left empty, it goes again. */
  fresh: boolean
  /** Its text when the editing began, put back by Escape or by leaving it empty. */
  original: string
  /** The map before the editing began: on Undo's list once, however many keys it took. */
  before: MindmapDoc
}

export function MindmapCanvas({
  doc,
  onChange,
  className,
}: {
  doc: MindmapDoc
  onChange: (next: MindmapDoc) => void
  className?: string
}) {
  const frame = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const nodeEls = useRef(new Map<string, HTMLElement>())
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map())
  // A new map starts on its title, ready to type; an old one starts with nothing picked.
  const [picked, setPicked] = useState<string | null>(() => (doc.nodes.length === 0 && !doc.title ? ROOT_ID : null))
  const [editing, setEditingState] = useState<Editing | null>(null)
  const editingRef = useRef<Editing | null>(null)
  const setEditing = (next: Editing | null) => {
    editingRef.current = next
    setEditingState(next)
  }

  // The latest document, so several changes in one event build on each other.
  const docRef = useRef(doc)
  docRef.current = doc
  const history = useRef<{ past: MindmapDoc[]; future: MindmapDoc[] }>({ past: [], future: [] })
  const record = (d: MindmapDoc) => {
    history.current.past = [...history.current.past.slice(-(HISTORY_MAX - 1)), d]
    history.current.future = []
  }

  // The map as this canvas last left it. Anything else coming in (another
  // device, the assistant) leaves nothing for Undo to step back through.
  const lastCommitted = useRef(serializeDoc(doc))
  const seenDoc = useRef(doc)
  if (seenDoc.current !== doc) {
    seenDoc.current = doc
    const now = serializeDoc(doc)
    if (now !== lastCommitted.current) {
      history.current = { past: [], future: [] }
      lastCommitted.current = now
    }
  }

  const commit = useCallback(
    (next: MindmapDoc, keep = true) => {
      if (keep) record(docRef.current)
      docRef.current = next
      lastCommitted.current = serializeDoc(next)
      onChange(next)
    },
    [onChange],
  )

  const layout = useMemo<Layout>(
    () => layoutMindmap(doc.nodes, (id) => sizes.get(id) ?? (id === ROOT_ID ? GUESS_ROOT : GUESS)),
    [doc.nodes, sizes],
  )
  const selected = picked && layout.nodes.has(picked) ? picked : null
  const editingId = editing && layout.nodes.has(editing.id) ? editing.id : null

  // Read every idea's box after each render; a change lays the map out again
  // before the frame is painted.
  useLayoutEffect(() => {
    let changed = false
    const next = new Map<string, Size>()
    for (const [id, el] of nodeEls.current) {
      const size = { w: el.offsetWidth, h: el.offsetHeight }
      const was = sizes.get(id)
      if (!was || Math.abs(was.w - size.w) > 0.5 || Math.abs(was.h - size.h) > 0.5) changed = true
      next.set(id, size)
    }
    if (changed || next.size !== sizes.size) setSizes(next)
  })

  const onTap = (target: EventTarget | null) => {
    const el = target instanceof Element ? target : null
    // A tap away from the idea being written puts it down first.
    if (editingRef.current) {
      finishEdit(true)
      refocus()
    }
    const fold = el?.closest<HTMLElement>('[data-fold]')?.dataset.fold
    if (fold) {
      toggleFold(fold)
      return
    }
    const id = el?.closest<HTMLElement>('[data-node]')?.dataset.node
    if (!id) {
      setPicked(null)
      return
    }
    if (id === selected && !editingId) startEdit(id)
    else setPicked(id)
  }
  const world = useRef<HTMLDivElement>(null)
  const { view, gliding, setView, zoomBy, bind } = usePanZoom(frame, world, onTap)

  // ---- The camera ----

  /**
   * The whole map in the frame. `readable` is the first look: it stops at a
   * size the words can still be read at (a wide map on a phone) and centres
   * the title instead, leaving the rest a drag away.
   */
  const fit = useCallback(
    (glide: boolean, readable = false) => {
      const el = frame.current
      if (!el) return
      const { minX, minY, maxX, maxY } = layout.bounds
      const w = el.clientWidth
      const h = el.clientHeight
      const k = Math.min(1, (w - FIT_PAD * 2) / Math.max(1, maxX - minX), (h - FIT_PAD * 2) / Math.max(1, maxY - minY))
      if (readable && k < READABLE_ZOOM) {
        setView({ k: READABLE_ZOOM, x: 0, y: 0 }, glide)
        return
      }
      const clamped = Math.max(MIN_ZOOM, k)
      setView({ k: clamped, x: (-(minX + maxX) / 2) * clamped, y: (-(minY + maxY) / 2) * clamped }, glide)
    },
    [layout, setView],
  )

  // Fitted once the ideas have been measured, the first time the map shows,
  // and again if they only came in after (a map opened on a new device), as
  // long as nothing's been changed here yet.
  const fitted = useRef<'none' | 'empty' | 'full'>('none')
  useLayoutEffect(() => {
    if (!sizes.size || fitted.current === 'full') return
    const full = doc.nodes.length > 0
    if (fitted.current === 'empty' && (!full || history.current.past.length)) return
    fitted.current = full ? 'full' : 'empty'
    fit(false, true)
  }, [sizes, fit, doc.nodes.length])

  // An idea picked off screen (by a key, or just added) is brought into view.
  const reveal = useRef<string | null>(null)
  useLayoutEffect(() => {
    const id = reveal.current
    const el = frame.current
    const p = id ? layout.nodes.get(id) : undefined
    if (!id || !el || !p || !sizes.has(id)) return
    reveal.current = null
    const margin = 32
    const halfW = el.clientWidth / 2 - margin
    const halfH = el.clientHeight / 2 - margin
    const sx = p.x * view.k + view.x
    const sy = p.y * view.k + view.y
    const rw = (p.w * view.k) / 2
    const rh = (p.h * view.k) / 2
    let dx = 0
    let dy = 0
    if (sx + rw > halfW) dx = halfW - (sx + rw)
    else if (sx - rw < -halfW) dx = -halfW - (sx - rw)
    if (sy + rh > halfH) dy = halfH - (sy + rh)
    else if (sy - rh < -halfH) dy = -halfH - (sy - rh)
    if (dx || dy) setView({ ...view, x: view.x + dx, y: view.y + dy }, true)
  }, [layout, sizes, view, setView])

  const pick = (id: string) => {
    setPicked(id)
    reveal.current = id
  }

  // ---- Changes ----

  const textOf = (id: string) => (id === ROOT_ID ? docRef.current.title : (findNode(docRef.current.nodes, id)?.node.text ?? ''))

  /**
   * Open an idea for writing, in the same task as the tap, so a phone raises
   * its keyboard. What's typed goes into the map as it's typed (so it's kept
   * even if the page goes), and on Undo's list as one change.
   */
  const openEditor = (next: Pick<Editing, 'id' | 'draft' | 'fresh'>, change?: MindmapDoc) => {
    const before = docRef.current
    const original = change ? '' : textOf(next.id)
    flushSync(() => {
      if (change) commit(change)
      else record(before)
      setPicked(next.id)
      setEditing({ ...next, original, before })
    })
    reveal.current = next.id
    const el = input.current
    if (!el) return
    el.focus({ preventScroll: true })
    if (!next.fresh) el.select()
  }

  const startEdit = (id: string, draft?: string) => {
    openEditor({ id, draft: draft ?? textOf(id), fresh: false })
    if (draft === undefined) return
    input.current?.setSelectionRange(draft.length, draft.length)
    writeText(id, tidyText(draft))
  }

  const canAdd = (depth: number) => {
    if (countNodes(docRef.current.nodes) >= MINDMAP_NODES_MAX) {
      toast(`A map holds up to ${MINDMAP_NODES_MAX} ideas`)
      return false
    }
    if (depth > MINDMAP_DEPTH_MAX) {
      toast(`Ideas go ${MINDMAP_DEPTH_MAX} levels deep at most`)
      return false
    }
    return true
  }

  const addChild = (parentId: string) => {
    const depth = parentId === ROOT_ID ? 1 : (findNode(docRef.current.nodes, parentId)?.depth ?? 0) + 1
    if (!canAdd(depth)) return
    const node = { id: newNodeId(), text: '', children: [] }
    const d = docRef.current
    openEditor({ id: node.id, draft: '', fresh: true }, { ...d, nodes: insertNode(d.nodes, parentId, node) })
  }

  const addSibling = (id: string) => {
    const found = id === ROOT_ID ? null : findNode(docRef.current.nodes, id)
    if (!found) return addChild(ROOT_ID)
    if (!canAdd(found.depth)) return
    const node = { id: newNodeId(), text: '', children: [] }
    const d = docRef.current
    openEditor(
      { id: node.id, draft: '', fresh: true },
      { ...d, nodes: insertNode(d.nodes, found.parentId, node, found.index + 1) },
    )
  }

  /** Take an idea off with everything under it, behind an Undo toast. */
  const remove = (id: string) => {
    if (id === ROOT_ID) return
    const d = docRef.current
    const found = findNode(d.nodes, id)
    if (!found) return
    commit({ ...d, nodes: removeNode(d.nodes, id) })
    const after = found.siblings[found.index + 1] ?? found.siblings[found.index - 1]
    pick(after?.id ?? found.parentId)
    const name = `“${tidyText(found.node.text) || 'Idea'}”`
    const below = countNodes(found.node.children)
    toast(below ? `Deleted ${name} and ${below} below` : `Deleted ${name}`, {
      action: {
        label: 'Undo',
        onClick: () => {
          const now = docRef.current
          const parent = found.parentId === ROOT_ID || findNode(now.nodes, found.parentId) ? found.parentId : ROOT_ID
          commit({ ...now, nodes: insertNode(now.nodes, parent, found.node, found.index) })
          pick(found.node.id)
        },
      },
    })
  }

  /** Put `text` into the map as the idea's (or the title's), without a step on Undo's list. */
  const writeText = (id: string, text: string) => {
    const d = docRef.current
    if (id === ROOT_ID) {
      if (text !== d.title) commit({ ...d, title: text }, false)
    } else {
      const found = findNode(d.nodes, id)
      if (found && found.node.text !== text) commit({ ...d, nodes: updateNode(d.nodes, id, (n) => ({ ...n, text })) }, false)
    }
  }

  /** The editing is over, so Undo's list gets the one step it took, or none. */
  const dropStep = (before: MindmapDoc) => {
    const past = history.current.past
    if (past[past.length - 1] === before) past.pop()
  }

  // Written in place. Escape puts the text back; left empty, a new idea goes
  // and an old one keeps its text (a title can be empty).
  const finishEdit = (keep: boolean): MindmapDoc => {
    const e = editingRef.current
    if (!e) return docRef.current
    setEditing(null)
    const text = tidyText(e.draft)
    if (e.id === ROOT_ID) {
      writeText(ROOT_ID, keep ? text : e.original)
      if (docRef.current.title === e.original) dropStep(e.before)
      return docRef.current
    }
    const found = findNode(docRef.current.nodes, e.id)
    if (!found) return docRef.current
    if (e.fresh && (!keep || !text)) {
      // Never there as far as Undo goes.
      dropStep(e.before)
      const d = docRef.current
      commit({ ...d, nodes: removeNode(d.nodes, e.id) }, false)
      pick(found.parentId)
      return docRef.current
    }
    writeText(e.id, keep && text ? text : e.original)
    if (!e.fresh && tidyText(e.original) === tidyText(textOf(e.id))) dropStep(e.before)
    return docRef.current
  }

  const toggleFold = (id: string) => {
    const d = docRef.current
    const found = findNode(d.nodes, id)
    if (!found?.node.children.length) return
    commit({ ...d, nodes: updateNode(d.nodes, id, (n) => ({ ...n, collapsed: n.collapsed ? undefined : true })) })
    pick(id)
  }

  const undo = () => {
    const prev = history.current.past.pop()
    if (!prev) return
    history.current.future.push(docRef.current)
    commit(prev, false)
  }
  const redo = () => {
    const next = history.current.future.pop()
    if (!next) return
    history.current.past.push(docRef.current)
    commit(next, false)
  }

  const refocus = () => frame.current?.focus({ preventScroll: true })

  // ---- Keys ----

  const onFrameKey = (e: ReactKeyboardEvent) => {
    if (e.target !== frame.current || e.nativeEvent.isComposing) return
    const mod = e.metaKey || e.ctrlKey
    const key = e.key
    if (mod) {
      const k = key.toLowerCase()
      if (k === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (k === 'y') {
        e.preventDefault()
        redo()
      } else if (k === '/' && selected) {
        e.preventDefault()
        toggleFold(selected)
      } else if (k === '=' || k === '+') {
        e.preventDefault()
        zoomBy(1.25, undefined, true)
      } else if (k === '-') {
        e.preventDefault()
        zoomBy(0.8, undefined, true)
      } else if (k === '0') {
        e.preventDefault()
        fit(true)
      }
      return
    }
    // With nothing picked, Tab leaves the canvas as it would anywhere.
    if (!selected) {
      if (key.startsWith('Arrow') || key === 'Enter') {
        e.preventDefault()
        pick(ROOT_ID)
      }
      return
    }
    const arrows: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
    if (arrows[key]) {
      e.preventDefault()
      if (e.altKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
        const d = docRef.current
        const next = shiftNode(d.nodes, selected, key === 'ArrowUp' ? -1 : 1)
        if (next !== d.nodes) commit({ ...d, nodes: next })
        return
      }
      const to = neighbour(layout, selected, arrows[key])
      if (to) pick(to)
      return
    }
    switch (key) {
      case 'Tab':
        if (e.shiftKey) {
          const parent = layout.nodes.get(selected)?.parentId
          if (!parent) return
          e.preventDefault()
          pick(parent)
          return
        }
        e.preventDefault()
        addChild(selected)
        return
      case 'Enter':
        e.preventDefault()
        addSibling(selected)
        return
      case 'F2':
      case ' ':
        e.preventDefault()
        startEdit(selected)
        return
      case 'Backspace':
      case 'Delete':
        e.preventDefault()
        remove(selected)
        return
      case 'Escape':
        e.preventDefault()
        setPicked(null)
        return
    }
    // Typing on a picked idea writes over it, as in a spreadsheet.
    if (key.length === 1 && !e.altKey) {
      e.preventDefault()
      startEdit(selected, key)
    }
  }

  const onInputKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    const id = editingRef.current?.id
    if (!id) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const after = finishEdit(true)
      if (id === ROOT_ID || findNode(after.nodes, id)) pick(id)
      refocus()
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      const after = finishEdit(true)
      if (id === ROOT_ID || findNode(after.nodes, id)) addChild(id)
      else refocus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      finishEdit(false)
      refocus()
    } else if (e.key === 'Enter') {
      // An idea is one line.
      e.preventDefault()
    }
  }

  // ---- Drawing ----

  const sel = selected ? layout.nodes.get(selected) : undefined
  const selHasKids = selected && selected !== ROOT_ID ? !!findNode(doc.nodes, selected)?.node.children.length : false
  const selFolded = !!sel && sel.folded > 0
  const grid = 22 * view.k

  return (
    <div className={cn('relative isolate overflow-hidden rounded-2xl border border-border bg-card', className)}>
      <div
        ref={frame}
        role="tree"
        aria-label="Mindmap"
        aria-activedescendant={selected ? nodeDomId(selected) : undefined}
        aria-describedby={HINT_ID}
        tabIndex={0}
        onKeyDown={onFrameKey}
        onPointerDown={(e) => {
          if ((e.target as Element).closest('textarea')) return
          // A finger's press mustn't turn into the mouse events (and focus moves) a browser makes up after it.
          if (e.pointerType !== 'mouse') e.preventDefault()
          bind.onPointerDown(e)
        }}
        onPointerMove={bind.onPointerMove}
        onPointerUp={bind.onPointerUp}
        onPointerCancel={bind.onPointerCancel}
        className={cn(
          'absolute inset-0 cursor-grab touch-none outline-none select-none active:cursor-grabbing [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset',
          gliding && 'transition-[background-position,background-size] duration-200 ease-out-quint motion-reduce:transition-none',
        )}
        style={{
          backgroundImage: 'radial-gradient(circle, var(--border) 1px, transparent 1.2px)',
          backgroundSize: `${grid}px ${grid}px`,
          backgroundPosition: `calc(50% + ${view.x}px) calc(50% + ${view.y}px)`,
        }}
      >
        <span id={HINT_ID} className="sr-only">
          Arrows move between ideas, Tab adds a subtopic, Enter a topic, and typing edits. Escape, then Tab, leaves the map.
        </span>
        <div
          ref={world}
          className={cn(
            'absolute left-1/2 top-1/2 origin-top-left',
            gliding && 'transition-transform duration-200 ease-out-quint motion-reduce:transition-none',
          )}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden>
            {layout.order.map((p) => {
              const parent = p.parentId ? layout.nodes.get(p.parentId) : undefined
              if (!parent) return null
              return (
                <path
                  key={p.id}
                  d={edgePath(parent, p)}
                  fill="none"
                  stroke={branchColor(p.branch)}
                  strokeWidth={p.depth === 1 ? 2.5 : 1.75}
                  strokeLinecap="round"
                  strokeOpacity={p.depth === 1 ? 0.9 : 0.7}
                />
              )
            })}
          </svg>
          {layout.order.map((p) => {
            const isRoot = p.id === ROOT_ID
            const text = isRoot ? doc.title : (findNode(doc.nodes, p.id)?.node.text ?? '')
            const color = branchColor(p.branch)
            const isEditing = editingId === p.id
            const hasKids = !isRoot && (p.childIds.length > 0 || p.folded > 0)
            return (
              <div
                key={p.id}
                ref={(el) => {
                  if (el) nodeEls.current.set(p.id, el)
                  else nodeEls.current.delete(p.id)
                }}
                id={nodeDomId(p.id)}
                role="treeitem"
                aria-level={p.depth + 1}
                aria-selected={selected === p.id}
                aria-expanded={hasKids ? p.folded === 0 : undefined}
                aria-label={text || (isRoot ? UNTITLED_MAP : 'Idea')}
                data-node={p.id}
                className={cn(
                  'absolute left-0 top-0 w-max min-w-12 max-w-60 leading-snug [overflow-wrap:anywhere]',
                  isRoot
                    ? 'rounded-2xl bg-foreground px-4 py-2.5 text-[17px] font-semibold text-background pointer-fine:text-[15px]'
                    : p.depth === 1
                      ? 'rounded-xl border-2 bg-card px-3 py-1.5 text-base font-medium pointer-fine:text-sm'
                      : 'rounded-lg border border-border bg-card px-2.5 py-1 text-base pointer-fine:text-[13px]',
                  selected === p.id && 'ring-2 ring-brand ring-offset-2 ring-offset-card',
                )}
                style={{
                  transform: `translate(${p.x - p.w / 2}px, ${p.y - p.h / 2}px)`,
                  borderColor: p.depth === 1 ? color : undefined,
                }}
              >
                {isEditing && editing ? (
                  <span className="grid">
                    <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-pre-wrap">
                      {editing.draft || (isRoot ? UNTITLED_MAP : 'Idea')}
                      {'​'}
                    </span>
                    <textarea
                      ref={input}
                      rows={1}
                      value={editing.draft}
                      aria-label={isRoot ? 'Mindmap title' : 'Idea'}
                      placeholder={isRoot ? UNTITLED_MAP : 'Idea'}
                      maxLength={isRoot ? MINDMAP_TITLE_MAX : MINDMAP_TEXT_MAX}
                      dir="auto"
                      autoComplete="off"
                      enterKeyHint="done"
                      onChange={(e) => {
                        const next = { ...editing, draft: e.target.value.replace(/\n/g, ' ') }
                        editingRef.current = next
                        setEditingState(next)
                        const text = tidyText(next.draft)
                        // Left empty for now, an old idea keeps its text until the editing's done.
                        writeText(next.id, text || next.fresh || next.id === ROOT_ID ? text : next.original)
                      }}
                      onKeyDown={onInputKey}
                      onBlur={() => {
                        if (editingRef.current?.id === p.id) finishEdit(true)
                      }}
                      className={cn(
                        'col-start-1 row-start-1 m-0 block min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 [font:inherit] text-inherit outline-none',
                        isRoot ? 'placeholder:text-background/50' : 'placeholder:text-muted-foreground/70',
                      )}
                    />
                  </span>
                ) : (
                  <span dir="auto" className={cn('block whitespace-pre-wrap', !text && (isRoot ? 'text-background/50' : 'text-muted-foreground/70'))}>
                    {text || (isRoot ? UNTITLED_MAP : 'Idea')}
                  </span>
                )}
                {p.folded > 0 && (
                  <span
                    data-fold={p.id}
                    aria-hidden
                    className={cn(
                      "num absolute top-1/2 flex h-5 min-w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-2 bg-card px-1 text-[11px] font-semibold before:absolute before:-inset-3 before:content-['']",
                      p.side < 0 ? 'right-full mr-1.5' : 'left-full ml-1.5',
                    )}
                    style={{ borderColor: color, color }}
                  >
                    {p.folded}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* The camera, top right. */}
      <div className="absolute right-2 top-2 flex items-center gap-1 rounded-full border border-border bg-popover/95 p-1 shadow-sm backdrop-blur">
        <BarButton label="Zoom out" keys={['⌘', '−']} onClick={() => zoomBy(0.8, undefined, true)}>
          <Minus />
        </BarButton>
        <BarButton label="Fit to screen" keys={['⌘', '0']} onClick={() => fit(true)}>
          <Scan />
        </BarButton>
        <BarButton label="Zoom in" keys={['⌘', '+']} onClick={() => zoomBy(1.25, undefined, true)}>
          <Plus />
        </BarButton>
      </div>

      {/* What you can do with the picked idea. */}
      {selected && !editingId && (
        <div
          role="toolbar"
          aria-label="Idea"
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-popover/95 p-1 shadow-md backdrop-blur"
        >
          <BarButton
            label="Add subtopic"
            keys={['Tab']}
            onClick={() => addChild(selected)}
          >
            <CornerDownRight />
          </BarButton>
          {selected !== ROOT_ID && (
            <BarButton label="Add topic" keys={['Enter']} onClick={() => addSibling(selected)}>
              <ListPlus />
            </BarButton>
          )}
          <BarButton label="Edit" keys={['F2']} onClick={() => startEdit(selected)}>
            <Pencil />
          </BarButton>
          {(selHasKids || selFolded) && (
            <BarButton
              label={selFolded ? 'Unfold' : 'Fold'}
              keys={['⌘', '/']}
              onClick={() => {
                toggleFold(selected)
                refocus()
              }}
            >
              {selFolded ? <ChevronsUpDown /> : <ChevronsDownUp />}
            </BarButton>
          )}
          {selected !== ROOT_ID && (
            <BarButton
              label="Delete"
              keys={['⌫']}
              destructive
              onClick={() => {
                remove(selected)
                refocus()
              }}
            >
              <Trash2 />
            </BarButton>
          )}
        </div>
      )}
    </div>
  )
}

function BarButton({
  label,
  keys,
  destructive,
  onClick,
  children,
}: {
  label: string
  keys: string[]
  destructive?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            onClick={onClick}
            className={cn('size-9 rounded-full pointer-fine:size-8', destructive && 'text-destructive hover:text-destructive')}
          >
            {children}
          </Button>
        }
      />
      <TooltipContent side="top">
        <span className="flex items-center gap-2">
          {label}
          <span className="hidden items-center gap-0.5 pointer-fine:flex">
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </span>
        </span>
      </TooltipContent>
    </Tooltip>
  )
}
