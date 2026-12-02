import { useMemo, useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { Check, Hash, Plus, Search } from 'lucide-react'
import { BottomSheet } from '@/components/BottomSheet'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useProjectTree, useTags } from '@/hooks/queries'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { projectColor } from '@/lib/constants'
import { newId } from '@/lib/id'
import { TAG_NAME_MAX, defaultTagColor, normTagName, scopeChain, tagKey } from '@/lib/tags'
import type { NewTag } from '@/lib/task-drafts'
import type { Tag } from '@/lib/types'
import { cn } from '@/lib/utils'

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i])

/** A tag made in the picker, dressed as a tag so it lists like one. */
export function newTagRow(t: NewTag): Tag {
  return { ...t, color: defaultTagColor(t.name), createdAt: 0 }
}

// A task's tags: the ones its project offers first (its own, then its parents',
// then the universal ones), searchable, several at a time. Searching also finds
// the other projects' tags, since any task can carry any tag, and a name that
// isn't a tag yet can be made here, in the task's project or universal. A made
// tag is only created when the task is saved. A popover under the chip on
// desktop, a sheet on a phone.
//
// A tap ticks a tag or unticks it, and the picker stays open for more. The
// ticks go out once, when it closes (Done, a tap outside, Esc, a swipe down).
export function TagPicker({
  tagIds,
  newTags,
  projectId,
  onPick,
  children,
}: {
  tagIds: string[]
  /** Tags made here that aren't saved yet. */
  newTags: NewTag[]
  /** The task's project, which decides what's offered first. */
  projectId: string | null
  onPick: (tagIds: string[], newTags: NewTag[]) => void
  /** The trigger. */
  children: React.ReactElement
}) {
  const desktop = useIsDesktop()
  const [open, setOpen] = useState(false)
  const [ticked, setTicked] = useState<string[]>([])
  const [made, setMade] = useState<NewTag[]>([])
  function openChange(next: boolean) {
    if (next) {
      setTicked(tagIds)
      setMade(newTags)
    } else {
      // A tag made and then unticked is never created.
      const kept = made.filter((t) => ticked.includes(t.id))
      if (!sameIds(ticked, tagIds) || kept.length !== newTags.length) onPick(ticked, kept)
    }
    setOpen(next)
  }
  const toggle = (id: string) =>
    setTicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const make = (name: string, scope: string | null) => {
    const tag = { id: newId('tag'), name, projectId: scope }
    setMade((prev) => [...prev, tag])
    setTicked((prev) => [...prev, tag.id])
  }
  // On a phone the keyboard would cover half the list you mostly pick from, so
  // only desktop starts in the search field. Not gated on `open`: a closed sheet
  // or popover drops its content anyway, and a closing one still shows the pick.
  const body = (
    <PickerBody
      ticked={ticked}
      made={made}
      projectId={projectId}
      onToggle={toggle}
      onMake={make}
      onDone={() => openChange(false)}
      autoFocus={desktop}
    />
  )

  if (desktop) {
    return (
      <Popover open={open} onOpenChange={openChange}>
        <PopoverTrigger render={children} />
        <PopoverContent align="start" className="[--list-height:var(--available-height)] w-72 overflow-hidden p-0" aria-label="Tags">
          {body}
        </PopoverContent>
      </Popover>
    )
  }
  return (
    <>
      {renderElement('button', { onClick: () => openChange(true) }, children)}
      <BottomSheet open={open} onOpenChange={openChange} title="Tags" className="h-[85dvh]">
        {body}
      </BottomSheet>
    </>
  )
}

interface Section {
  key: string
  label: string
  tags: Tag[]
  /** Tags from outside the task's scopes, which name their project. */
  other?: boolean
}

function PickerBody({
  ticked,
  made,
  projectId,
  onToggle,
  onMake,
  onDone,
  autoFocus,
}: {
  ticked: string[]
  made: NewTag[]
  projectId: string | null
  onToggle: (id: string) => void
  onMake: (name: string, projectId: string | null) => void
  onDone: () => void
  autoFocus: boolean
}) {
  const [query, setQuery] = useState('')
  // What the task carried when the picker opened. A tag from another project
  // stays listed after it's unticked, so it can be ticked again.
  const [pinned] = useState(ticked)
  const tags = useTags()
  const tree = useProjectTree()
  const all = useMemo(() => [...tags, ...made.map(newTagRow)], [tags, made])
  const name = normTagName(query)
  const needle = name.toLowerCase()
  const inProject = projectId && tree.byId.has(projectId) ? projectId : null

  const sections = useMemo((): Section[] => {
    const chain = scopeChain(tree, projectId)
    const matches = (t: Tag) => !needle || t.name.toLowerCase().includes(needle)
    const sorted = (list: Tag[]) => list.sort((a, b) => a.name.localeCompare(b.name))
    const inChain = new Set<string | null>(chain)
    const scoped = chain.map((scope) => ({
      key: scope ?? 'universal',
      label: scope ? (tree.byId.get(scope)?.name ?? 'Project') : 'Universal',
      tags: sorted(all.filter((t) => t.projectId === scope && matches(t))),
    }))
    const other = sorted(
      all.filter(
        (t) => !inChain.has(t.projectId) && (needle ? matches(t) : pinned.includes(t.id) || ticked.includes(t.id)),
      ),
    )
    return [...scoped, { key: 'other', label: 'Other projects', tags: other, other: true }].filter(
      (s) => s.tags.length,
    )
  }, [all, tree, projectId, needle, pinned, ticked])

  // Making a tag: in the task's project, or universal. Each is offered while
  // that scope has no tag by the name.
  const taken = (scope: string | null) => all.some((t) => t.projectId === scope && tagKey(t.name) === tagKey(name))
  const fits = name.length > 0 && name.length <= TAG_NAME_MAX
  const creates = fits
    ? [
        ...(inProject && !taken(inProject)
          ? [{ scope: inProject, label: `Create #${name} in ${tree.byId.get(inProject)!.name}` }]
          : []),
        ...(!taken(null) ? [{ scope: null, label: `Create #${name} (universal)` }] : []),
      ]
    : []
  const first = sections[0]?.tags[0]
  const projectName = (t: Tag) => (t.projectId && tree.byId.get(t.projectId)?.name) || 'Archived project'

  return (
    <div className="flex h-full flex-col md:max-h-[min(28rem,var(--list-height))]">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 pb-3 md:px-3 md:py-2.5">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            // Enter ticks the first match, or makes the tag when nothing
            // matches, and clears the search for the next one. With nothing
            // typed, it's Done.
            if (!name) onDone()
            else if (first) onToggle(first.id)
            else if (creates[0]) onMake(name, creates[0].scope)
            else return
            setQuery('')
          }}
          type="search"
          enterKeyHint="go"
          placeholder="Search or make a tag"
          aria-label="Search tags"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          // 16px on a touch screen, or iOS zooms the page when it takes focus.
          className="h-9 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground/60 md:h-7 pointer-fine:text-sm"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {sections.map((s) => (
          <div key={s.key}>
            <p className="px-4 pb-1 pt-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:px-3">
              {s.label}
            </p>
            {s.tags.map((t) => (
              <TagRow
                key={t.id}
                tag={t}
                meta={s.other ? projectName(t) : undefined}
                selected={ticked.includes(t.id)}
                onSelect={() => onToggle(t.id)}
              />
            ))}
          </div>
        ))}
        {creates.map((c) => (
          <button
            key={c.scope ?? 'universal'}
            type="button"
            onClick={() => {
              onMake(name, c.scope)
              setQuery('')
            }}
            className={rowCls}
          >
            <span className="flex size-[18px] shrink-0 items-center justify-center text-muted-foreground">
              <Plus className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate text-[15px] md:text-sm">{c.label}</span>
          </button>
        ))}
        {name && !fits && (
          <p className="px-4 py-3 text-sm text-muted-foreground md:px-3">
            A tag name can be up to {TAG_NAME_MAX} characters.
          </p>
        )}
        {!name && sections.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No tags yet. Type a name to make one.</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border px-4 pt-3 md:px-3 md:py-2">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground md:text-xs">
          {ticked.length ? `${ticked.length} ${ticked.length === 1 ? 'tag' : 'tags'}` : 'Pick one or more'}
        </span>
        <Button className="h-11 rounded-full px-6 md:h-8 md:px-4" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  )
}

const rowCls =
  'flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left hover:bg-accent/60 active:bg-accent md:min-h-9 md:px-3 md:py-1.5'

function TagRow({
  tag,
  meta,
  selected,
  onSelect,
}: {
  tag: Tag
  meta?: string
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect} className={rowCls}>
      <span className="flex size-[18px] shrink-0 items-center justify-center">
        <Hash className="size-4" style={{ color: projectColor(tag.color).dot }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-[15px] md:text-sm', selected && 'font-semibold')}>{tag.name}</span>
        {meta && <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{meta}</span>}
      </span>
      {selected && <Check className="size-4 shrink-0" />}
    </button>
  )
}
