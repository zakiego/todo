import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, Hash, Plus, Search } from 'lucide-react'
import { useProjectTree, useTagCounts, useTags } from '@/hooks/queries'
import { EmptyState } from '@/components/EmptyState'
import { ScreenHeader } from '@/components/ScreenHeader'
import { SectionHeader } from '@/components/SectionHeader'
import { useTagDialogs } from '@/components/TagDialogs'
import { Button } from '@/components/ui/button'
import { projectColor } from '@/lib/constants'
import { normTagName } from '@/lib/tags'
import type { Tag } from '@/lib/types'
import { formatCount } from '@/lib/utils'

interface Section {
  key: string
  label: string
  tone?: string
  tags: Tag[]
}

// Every tag, grouped by where it's offered: the universal ones first, then each
// project's, in sidebar order. A tag whose project the app doesn't show (an
// archived one) comes last, under Other. The search narrows them by name.
export function Tags() {
  const tags = useTags()
  const tree = useProjectTree()
  const openCounts = useTagCounts()
  const dialogs = useTagDialogs()
  const [query, setQuery] = useState('')
  const needle = normTagName(query).toLowerCase()

  const sections = useMemo((): Section[] => {
    const shown = needle ? tags.filter((t) => t.name.toLowerCase().includes(needle)) : tags
    return [
      { key: 'universal', label: 'Universal', tags: shown.filter((t) => t.projectId === null) },
      ...tree.rows.map(({ project: p }) => ({
        key: p.id,
        label: p.name,
        tone: projectColor(p.color).dot,
        tags: shown.filter((t) => t.projectId === p.id),
      })),
      { key: 'other', label: 'Other', tags: shown.filter((t) => t.projectId && !tree.byId.has(t.projectId)) },
    ].filter((s) => s.tags.length)
  }, [tags, tree, needle])

  return (
    <div>
      <ScreenHeader
        subtitle={`${formatCount(tags.length)} ${tags.length === 1 ? 'tag' : 'tags'}`}
        title="Tags"
        action={
          // The after: overlay grows the 36px button to a 44px touch target.
          <Button
            variant="outline"
            className="relative gap-2 after:absolute after:-inset-1"
            onClick={() => dialogs.create()}
          >
            <Plus className="size-4" />
            New tag
          </Button>
        }
      />

      {tags.length > 0 ? (
        <>
          <label className="mb-7 flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              type="search"
              enterKeyHint="search"
              placeholder="Search tags"
              aria-label="Search tags"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              // 16px on a touch screen, or iOS zooms the page when it takes focus.
              className="h-full w-full bg-transparent text-base outline-none placeholder:text-muted-foreground/60 pointer-fine:text-sm"
            />
          </label>
          <div className="flex flex-col gap-7">
            {sections.map((s) => (
              <section key={s.key}>
                <SectionHeader label={s.label} tone={s.tone} count={s.tags.length} />
                <ul className="divide-y divide-dashed divide-border overflow-hidden rounded-2xl border border-border bg-card px-4">
                  {s.tags.map((t) => (
                    <li key={t.id}>
                      <TagLink tag={t} open={openCounts.get(t.id) ?? 0} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {sections.length === 0 && (
              <p className="py-10 text-center text-sm text-muted-foreground">No tag matches “{query.trim()}”.</p>
            )}
          </div>
        </>
      ) : (
        <EmptyState
          icon={Hash}
          title="No tags yet"
          description="Tag tasks across projects, like #errand or #waiting. A tag can belong to one project or go everywhere."
          action={
            <Button variant="outline" onClick={() => dialogs.create()}>
              New tag
            </Button>
          }
        />
      )}
    </div>
  )
}

function TagLink({ tag, open }: { tag: Tag; open: number }) {
  return (
    <Link
      to="/tags/$tagId"
      params={{ tagId: tag.id }}
      preload="viewport"
      className="-mx-4 flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent"
    >
      <Hash className="size-4 shrink-0" style={{ color: projectColor(tag.color).dot }} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{tag.name}</span>
      {open > 0 && (
        <span className="num text-[13px] text-muted-foreground">
          {formatCount(open)}
          <span className="sr-only"> open</span>
        </span>
      )}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
    </Link>
  )
}
