import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CalendarDays, ChevronRight, Hash, Search } from 'lucide-react'
import { BottomSheet } from '@/components/BottomSheet'
import { TaskCheckbox } from '@/components/TaskCheckbox'
import { ProjectDot, TagPill } from '@/components/pills'
import { useProjects, useTagCounts, useTagMap, useTags, useTasks } from '@/hooks/queries'
import { useTaskActions } from '@/hooks/useTaskActions'
import { useTaskEditor } from '@/components/TaskEditorProvider'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { PRIORITY_META, projectColor } from '@/lib/constants'
import { relativeDayLabel } from '@/lib/date'
import { SEARCH_LIMIT, searchTags, searchTasks } from '@/lib/task-search'
import { cn } from '@/lib/utils'

export function SearchSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  // ⌘K is the way in on a desktop, so there it's on screen with the keypress.
  const desktop = useIsDesktop()
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Search tasks" className="h-[92dvh]" instant={desktop}>
      <Body close={() => onOpenChange(false)} />
    </BottomSheet>
  )
}

function Body({ close }: { close: () => void }) {
  const [query, setQuery] = useState('')
  const { tasks } = useTasks()
  const projects = useProjects()
  const tags = useTags()
  const tagMap = useTagMap()
  const openCounts = useTagCounts()
  const actions = useTaskActions()
  const { open: openEditor } = useTaskEditor()
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  // "#inp" lists the tags it names first, then only the tasks carrying one.
  const tagHits = useMemo(() => searchTags(tags, query), [tags, query])
  const results = useMemo(() => searchTasks(tasks, projects, query, tagMap), [tasks, projects, query, tagMap])

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 pb-3">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          type="search"
          enterKeyHint="search"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Search tasks…"
          aria-label="Search tasks"
          // 16px, or iOS zooms the page when it takes focus.
          className="h-9 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground/60"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {tagHits.map((tag) => {
          const open = openCounts.get(tag.id) ?? 0
          const scope = tag.projectId ? projectMap.get(tag.projectId) : undefined
          return (
            <Link
              key={tag.id}
              to="/tags/$tagId"
              params={{ tagId: tag.id }}
              onClick={close}
              className="flex w-full items-center gap-3 px-4 py-2.5 active:bg-accent"
            >
              <span className="flex h-[1lh] shrink-0 items-center text-[15px]">
                <Hash className="size-[22px] p-0.5" style={{ color: projectColor(tag.color).dot }} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{tag.name}</span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                  {scope?.name ?? (tag.projectId ? 'Archived project' : 'Universal')}
                  {open > 0 && ` · ${open} open`}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" aria-hidden />
            </Link>
          )
        })}
        {tagHits.length > 0 && results.length > 0 && <div className="mx-4 my-1 border-t border-dashed border-border" />}
        {results.map((t) => {
          const project = t.projectId ? projectMap.get(t.projectId) : undefined
          return (
            <div
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                close()
                openEditor({ task: t })
              }}
              className="flex w-full items-start gap-3 px-4 py-2.5 text-left active:bg-accent"
            >
              {/* One title line tall with the circle centred in it, the same
                  alignment a task row uses, on this row's own type (15px at the
                  inherited leading). */}
              <div className="flex h-[1lh] shrink-0 items-center text-[15px]">
                <TaskCheckbox
                  checked={t.completed}
                  cancelled={t.status === 'cancelled'}
                  inProgress={t.status === 'in_progress'}
                  tint={PRIORITY_META[t.priority].token}
                  onCheckedChange={(c) => actions.toggle(t, c)}
                />
              </div>
              <div className="min-w-0 flex-1">
                <p
                  dir="auto"
                  className={cn('truncate text-[15px] font-medium', t.completed && 'text-muted-foreground line-through')}
                >
                  {t.title}
                </p>
                {/* Wraps instead of squeezing the project into a tall stack. */}
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span className="inline-flex max-w-full min-w-0 items-center gap-1">
                    {project ? <ProjectDot color={project.color} /> : null}
                    <span className="min-w-0 truncate">{project?.name ?? 'Inbox'}</span>
                  </span>
                  {t.dueDate && (
                    <span className="inline-flex shrink-0 items-center gap-1">
                      <CalendarDays className="size-3" />
                      {relativeDayLabel(t.dueDate)}
                    </span>
                  )}
                  {t.tagIds.flatMap((id) => {
                    const tag = tagMap.get(id)
                    return tag ? [<TagPill key={id} tag={tag} className="px-1.5 py-0" />] : []
                  })}
                </p>
              </div>
            </div>
          )
        })}
        {results.length === SEARCH_LIMIT && (
          <p className="px-4 py-4 text-center text-xs text-muted-foreground">
            Showing the first {SEARCH_LIMIT}. Add a word to narrow it down.
          </p>
        )}
        {query.trim() && results.length === 0 && tagHits.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing matches “{query.trim()}”.</p>
        )}
        {!query.trim() && (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            Search every task by title, notes, tag or project. Start with # for tags.
          </p>
        )}
      </div>
    </div>
  )
}
