import { useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { OptionPicker } from '@/components/OptionPicker'
import { PROJECT_COLOR_KEYS, projectColor, projectIndent } from '@/lib/constants'
import { subtreeIds } from '@/lib/project-tree'
import type { ProjectTree } from '@/lib/project-tree'
import type { Project } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ProjectDot } from './pills'

// The palette as a row of swatches, for the project and tag dialogs.
export function ColorSwatches({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {PROJECT_COLOR_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-label={key}
          aria-pressed={value === key}
          className={cn(
            'size-7 rounded-full transition-[scale,box-shadow] duration-150 ease-out-quint active:scale-90',
            value === key && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
          )}
          style={{ backgroundColor: projectColor(key).dot }}
        />
      ))}
    </div>
  )
}

// One project from the tree, or none: a project's parent (none = the top
// level), a tag's scope (none = universal). `moving` leaves a project and its
// own sub-projects out, since the server rejects that loop. A sheet on a phone,
// a dropdown on desktop (OptionPicker).
export function ProjectTreePicker({
  value,
  onChange,
  tree,
  moving,
  label,
  none,
}: {
  value: string | null
  onChange: (id: string | null) => void
  tree: ProjectTree<Project>
  moving?: string
  /** What the choice is, for screen readers: "Parent project", "Scope". */
  label: string
  /** What no project means here. */
  none: { label: string; icon: LucideIcon }
}) {
  const current = value ? tree.byId.get(value) : undefined
  const rows = useMemo(() => {
    const skip = moving ? subtreeIds(tree, moving) : new Set<string>()
    return tree.rows.filter((r) => !skip.has(r.project.id))
  }, [tree, moving])
  const NoneIcon = none.icon
  return (
    <OptionPicker
      title={label}
      value={value ?? 'none'}
      onSelect={(v) => onChange(v === 'none' ? null : v)}
      className="max-h-(--available-height) max-w-64 min-w-44 overflow-y-auto"
      options={[
        { value: 'none', label: none.label, icon: <NoneIcon className="size-4 text-muted-foreground" /> },
        ...rows.map(({ project: p, depth }) => ({
          value: p.id,
          label: p.name,
          icon: <ProjectDot color={p.color} className="mx-1" />,
          indent: projectIndent(depth, 12),
        })),
      ]}
    >
      <button
        type="button"
        aria-label={`${label}: ${current?.name ?? none.label}`}
        className="-ml-2.5 inline-flex h-9 min-w-0 items-center gap-2 rounded-full px-2.5 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent"
      >
        {current ? (
          <ProjectDot color={current.color} className="mx-0.5" />
        ) : (
          <NoneIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate">{current?.name ?? none.label}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </OptionPicker>
  )
}
