import { useState } from 'react'
import { Inbox, Layers, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { BottomSheet, SheetChips, SheetRow, SheetSection } from '@/components/BottomSheet'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { ProjectDot } from '@/components/pills'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { projectIndent } from '@/lib/constants'
import { INBOX_FILTER, projectFilter } from '@/lib/project-filter'
import type { ProjectTree } from '@/lib/project-tree'
import type { Project } from '@/lib/types'
import {
  SORT_DEFAULT_DIR,
  type TaskGroupKey,
  type TaskSubGroupKey,
  type ViewPrefs,
} from '@/lib/view-prefs'
import type { TaskSortDir, TaskSortKey } from '@/lib/task-sort'

const GROUP_LABEL: Record<TaskGroupKey, string> = {
  default: 'Smart',
  date: 'Due date',
  project: 'Project',
  priority: 'Priority',
  tag: 'Tag',
  none: 'None',
}

// The second level, offered once a first one is picked ("Project, then Due date").
const SUB_GROUP_LABEL: Record<TaskSubGroupKey, string> = {
  none: 'None',
  date: 'Due date',
  project: 'Project',
  priority: 'Priority',
  tag: 'Tag',
}

const ALL_SUB_AXES: TaskSubGroupKey[] = ['date', 'project', 'priority', 'tag']

const SORT_OPTIONS: { key: TaskSortKey; label: string }[] = [
  { key: 'default', label: 'Smart' },
  { key: 'dueDate', label: 'Due date' },
  { key: 'priority', label: 'Priority' },
  { key: 'title', label: 'Name' },
  { key: 'created', label: 'Date added' },
]

// Direction labels adapt to the sort key ("Highest first" beats "Descending").
const DIR_LABEL: Record<Exclude<TaskSortKey, 'default'>, Record<TaskSortDir, string>> = {
  dueDate: { asc: 'Earliest first', desc: 'Latest first' },
  priority: { desc: 'Highest first', asc: 'Lowest first' },
  title: { asc: 'A to Z', desc: 'Z to A' },
  created: { desc: 'Newest first', asc: 'Oldest first' },
}

const ALL_GROUP_KEYS: TaskGroupKey[] = ['default', 'date', 'project', 'priority', 'tag', 'none']

// A second level only splits on an axis the first level hasn't used. 'default'
// is the screen's smart grouping, so it stands in for the axis that grouping
// already splits on (Upcoming groups by day; everywhere else, due buckets).
function subChoices(
  groupBy: TaskGroupKey,
  subAxes: TaskSubGroupKey[],
  smartGroup: TaskSubGroupKey,
): TaskSubGroupKey[] {
  if (groupBy === 'none') return []
  const primary = groupBy === 'default' ? smartGroup : groupBy
  return ['none', ...subAxes.filter((k) => k !== primary)]
}

// Switching the first level drops a second one that now splits on the same axis.
function groupPatch(key: TaskGroupKey, subGroupBy: TaskSubGroupKey): Partial<ViewPrefs> {
  const keep = key !== 'none' && key !== subGroupBy
  return { groupBy: key, subGroupBy: keep ? subGroupBy : 'none' }
}

// The Project choice: every project, the Inbox, or all of them. 'all' stands
// for no filter, so a radio group and the chips can hold it as a value.
const ALL_PROJECTS = 'all'

interface ProjectChoice {
  value: string
  label: string
  icon: React.ReactNode
  depth: number
  /** The parent's name, for a sub-project on a chip, which can't indent. */
  parent?: string
}

function projectChoices(tree: ProjectTree<Project>): ProjectChoice[] {
  return [
    { value: ALL_PROJECTS, label: 'All projects', icon: <Layers className="size-4 text-muted-foreground" />, depth: 0 },
    { value: INBOX_FILTER, label: 'Inbox', icon: <Inbox className="size-4 text-muted-foreground" />, depth: 0 },
    ...tree.rows.map(({ project: p, depth }) => {
      const parentId = tree.parentOf.get(p.id)
      return {
        value: p.id,
        label: p.name,
        icon: <ProjectDot color={p.color} className="mx-1" />,
        depth,
        parent: parentId ? tree.byId.get(parentId)?.name : undefined,
      }
    }),
  ]
}

// The filter as a choice value: a project that's gone reads as all of them.
function projectValue(tree: ProjectTree<Project>, id: string | null): string {
  const filter = projectFilter(tree, id)
  if (!filter) return ALL_PROJECTS
  return filter.kind === 'inbox' ? INBOX_FILTER : filter.projectId
}

const projectPatch = (value: string): Partial<ViewPrefs> => ({ projectId: value === ALL_PROJECTS ? null : value })

interface ViewMenuProps {
  prefs: ViewPrefs
  isCustom: boolean
  onUpdate: (patch: Partial<ViewPrefs>) => void
  onReset: () => void
  /** Which group-by choices this screen offers (e.g. no 'project' inside a project). */
  groupKeys?: TaskGroupKey[]
  /** Which axes this screen can split a group on a second time. */
  subAxes?: TaskSubGroupKey[]
  /** The axis 'Smart' already groups on, when it is one of `subAxes`. */
  smartGroup?: TaskSubGroupKey
  /** Offer a "Show completed" toggle (screens that hide them by default). */
  completedToggle?: boolean
  /** Offer narrowing the list to one project, from this tree. */
  projects?: ProjectTree<Project>
}

// How a list is grouped and sorted: a dropdown on desktop, the same choices as
// chip rows in a sheet on a phone, where a 32px radio item is a poor target.
export function ViewMenu(props: ViewMenuProps) {
  const desktop = useIsDesktop()
  return desktop ? <ViewDropdown {...props} /> : <ViewSheet {...props} />
}

// The trigger is the same either way.
function ViewButton(props: React.ComponentProps<typeof Button>) {
  return (
    <Button variant="outline" size="icon" aria-label="View options" {...props}>
      <SlidersHorizontal className="size-4" />
    </Button>
  )
}

function ViewSheet({
  prefs,
  isCustom,
  onUpdate,
  onReset,
  groupKeys = ALL_GROUP_KEYS,
  subAxes = ALL_SUB_AXES,
  smartGroup = 'none',
  completedToggle = false,
  projects,
}: ViewMenuProps) {
  const [open, setOpen] = useState(false)
  const { groupBy, subGroupBy, sortBy, sortDir, showCompleted } = prefs
  const dirOrder: TaskSortDir[] = SORT_DEFAULT_DIR[sortBy] === 'desc' ? ['desc', 'asc'] : ['asc', 'desc']
  const subKeys = subChoices(groupBy, subAxes, smartGroup)
  return (
    <>
      <ViewButton onClick={() => setOpen(true)} />
      <BottomSheet open={open} onOpenChange={setOpen} title="View options">
        {projects && (
          <SheetSection label="Project">
            <SheetChips
              value={projectValue(projects, prefs.projectId)}
              choices={projectChoices(projects).map(({ value, label, icon, parent }) => ({
                value,
                label,
                icon,
                meta: parent && `in ${parent}`,
              }))}
              onSelect={(v) => onUpdate(projectPatch(v))}
            />
          </SheetSection>
        )}
        <SheetSection label="Group by">
          <SheetChips
            value={groupBy}
            choices={ALL_GROUP_KEYS.filter((k) => groupKeys.includes(k)).map((k) => ({
              value: k,
              label: GROUP_LABEL[k],
            }))}
            onSelect={(v) => onUpdate(groupPatch(v as TaskGroupKey, subGroupBy))}
          />
        </SheetSection>
        {subKeys.length > 1 && (
          <SheetSection label="Then by">
            <SheetChips
              value={subGroupBy}
              choices={subKeys.map((k) => ({ value: k, label: SUB_GROUP_LABEL[k] }))}
              onSelect={(v) => onUpdate({ subGroupBy: v as TaskSubGroupKey })}
            />
          </SheetSection>
        )}
        <SheetSection label="Sort by">
          <SheetChips
            value={sortBy}
            choices={SORT_OPTIONS.map((o) => ({ value: o.key, label: o.label }))}
            onSelect={(v) => {
              const key = v as TaskSortKey
              onUpdate({ sortBy: key, sortDir: SORT_DEFAULT_DIR[key] })
            }}
          />
        </SheetSection>
        {sortBy !== 'default' && (
          <SheetSection label="Order">
            <SheetChips
              value={sortDir}
              choices={dirOrder.map((d) => ({ value: d, label: DIR_LABEL[sortBy][d] }))}
              onSelect={(v) => onUpdate({ sortDir: v as TaskSortDir })}
            />
          </SheetSection>
        )}
        {completedToggle && (
          <SheetSection>
            <SheetRow
              label="Show completed"
              onSelect={() => onUpdate({ showCompleted: !showCompleted })}
              trailing={
                <Switch
                  checked={showCompleted}
                  onCheckedChange={(v) => onUpdate({ showCompleted: v })}
                  aria-label="Show completed"
                  render={<button tabIndex={-1} />}
                />
              }
            />
          </SheetSection>
        )}
        {isCustom && (
          <SheetSection>
            <SheetRow
              icon={<RotateCcw />}
              label="Reset view"
              onSelect={() => {
                onReset()
                setOpen(false)
              }}
            />
          </SheetSection>
        )}
      </BottomSheet>
    </>
  )
}

function ViewDropdown({
  prefs,
  isCustom,
  onUpdate,
  onReset,
  groupKeys = ALL_GROUP_KEYS,
  subAxes = ALL_SUB_AXES,
  smartGroup = 'none',
  completedToggle = false,
  projects,
}: ViewMenuProps) {
  const { groupBy, subGroupBy, sortBy, sortDir, showCompleted } = prefs
  // Show the sort key's natural direction first.
  const dirOrder: TaskSortDir[] =
    SORT_DEFAULT_DIR[sortBy] === 'desc' ? ['desc', 'asc'] : ['asc', 'desc']
  const subKeys = subChoices(groupBy, subAxes, smartGroup)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<ViewButton />} />
      <DropdownMenuContent align="end" className="min-w-48">
        {projects && <ProjectSubmenu tree={projects} projectId={prefs.projectId} onUpdate={onUpdate} />}
        <DropdownMenuRadioGroup
          value={groupBy}
          onValueChange={(v) => onUpdate(groupPatch(v as TaskGroupKey, subGroupBy))}
        >
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Group by</DropdownMenuLabel>
          {ALL_GROUP_KEYS.filter((k) => groupKeys.includes(k)).map((k) => (
            <DropdownMenuRadioItem key={k} value={k} closeOnSelect={false}>
              {GROUP_LABEL[k]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {subKeys.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={subGroupBy}
              onValueChange={(v) => onUpdate({ subGroupBy: v as TaskSubGroupKey })}
            >
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Then by</DropdownMenuLabel>
              {subKeys.map((k) => (
                <DropdownMenuRadioItem key={k} value={k} closeOnSelect={false}>
                  {SUB_GROUP_LABEL[k]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={sortBy}
          onValueChange={(v) => {
            const key = v as TaskSortKey
            onUpdate({ sortBy: key, sortDir: SORT_DEFAULT_DIR[key] })
          }}
        >
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Sort by</DropdownMenuLabel>
          {SORT_OPTIONS.map((o) => (
            <DropdownMenuRadioItem key={o.key} value={o.key} closeOnSelect={false}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {sortBy !== 'default' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={sortDir}
              onValueChange={(v) => onUpdate({ sortDir: v as TaskSortDir })}
            >
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Order</DropdownMenuLabel>
              {dirOrder.map((d) => (
                <DropdownMenuRadioItem key={d} value={d} closeOnSelect={false}>
                  {DIR_LABEL[sortBy][d]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
        {completedToggle && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSwitchItem
              checked={showCompleted}
              onCheckedChange={(v) => onUpdate({ showCompleted: v })}
              closeOnSelect={false}
            >
              Show completed
            </DropdownMenuSwitchItem>
          </>
        )}
        {isCustom && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onReset}>
              <RotateCcw className="size-4" />
              Reset view
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// One row that names the current choice and opens the project list beside the
// menu, so a long list of projects doesn't push Group by and Sort by down.
function ProjectSubmenu({
  tree,
  projectId,
  onUpdate,
}: {
  tree: ProjectTree<Project>
  projectId: string | null
  onUpdate: (patch: Partial<ViewPrefs>) => void
}) {
  const choices = projectChoices(tree)
  const value = projectValue(tree, projectId)
  const current = choices.find((c) => c.value === value)!
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          Project
          <span className="min-w-0 flex-1 truncate pl-4 text-right text-muted-foreground">{current.label}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-h-(--available-height) max-w-64 min-w-44 overflow-y-auto">
          <DropdownMenuRadioGroup value={value} onValueChange={(v) => onUpdate(projectPatch(v))}>
            {choices.map((c) => (
              <DropdownMenuRadioItem
                key={c.value}
                value={c.value}
                closeOnSelect={false}
                style={c.depth ? { paddingLeft: 32 + projectIndent(c.depth, 12) } : undefined}
              >
                {c.icon}
                <span className="truncate">{c.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
    </>
  )
}
