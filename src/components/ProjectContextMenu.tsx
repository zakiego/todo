import { useCallback, useState } from 'react'
import { Archive, FolderPlus, Pencil, Plus, Trash2 } from 'lucide-react'
import { renderElement } from '@ui-sdk/react/primitive'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { BottomSheet, SheetHeading, SheetRow, SheetSection } from '@/components/BottomSheet'
import { useFocusHandoff } from '@/hooks/useFocusHandoff'
import { useLongPress } from '@/hooks/useLongPress'
import { useProjectArchive } from '@/hooks/useProjectArchive'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import type { Project } from '@/lib/types'
import { useProjectDialogs } from './ProjectDialogs'
import { useTaskEditor } from './TaskEditorProvider'

// A project link's actions, from a right-click on desktop or a press-and-hold on
// a phone. `children` is the link, which becomes the trigger.
export function ProjectContextMenu({ project, children }: { project: Project; children: React.ReactElement }) {
  const desktop = useIsDesktop()
  return desktop ? (
    <ProjectRightClickMenu project={project}>{children}</ProjectRightClickMenu>
  ) : (
    <ProjectPressSheet project={project}>{children}</ProjectPressSheet>
  )
}

function ProjectPressSheet({ project, children }: { project: Project; children: React.ReactElement }) {
  const { open } = useTaskEditor()
  const dialogs = useProjectDialogs()
  const { archive } = useProjectArchive()
  const [sheet, setSheet] = useState(false)
  const press = useLongPress(useCallback(() => setSheet(true), []))
  const run = (action: () => void) => {
    setSheet(false)
    action()
  }
  return (
    <>
      {renderElement('div', { ...press.props, 'data-open': sheet ? '' : undefined }, children)}
      <BottomSheet open={sheet} onOpenChange={setSheet} title={project.name}>
        <SheetHeading title={project.name} />
        <SheetSection>
          <SheetRow
            icon={<Plus />}
            label="New task in this project"
            onSelect={() => run(() => open({ defaults: { projectId: project.id } }))}
          />
          <SheetRow
            icon={<FolderPlus />}
            label="Add sub-project…"
            onSelect={() => run(() => dialogs.create({ parentId: project.id }))}
          />
          <SheetRow icon={<Pencil />} label="Edit project…" onSelect={() => run(() => dialogs.edit(project))} />
          <SheetRow icon={<Archive />} label="Archive project" onSelect={() => run(() => archive(project))} />
          <SheetRow
            icon={<Trash2 />}
            destructive
            label="Delete project…"
            onSelect={() => run(() => dialogs.remove(project))}
          />
        </SheetSection>
      </BottomSheet>
    </>
  )
}

// The items that open a dialog hand focus over to it.
function ProjectRightClickMenu({ project, children }: { project: Project; children: React.ReactElement }) {
  const { open } = useTaskEditor()
  const dialogs = useProjectDialogs()
  const { archive } = useProjectArchive()
  const focus = useFocusHandoff()
  return (
    <ContextMenu {...focus.menuProps}>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent {...focus.contentProps} className="max-w-64">
        <ContextMenuItem onSelect={() => focus.handOff(() => open({ defaults: { projectId: project.id } }))}>
          <Plus />
          <span className="truncate">New task in {project.name}</span>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => focus.handOff(() => dialogs.create({ parentId: project.id }))}>
          <FolderPlus />
          Add sub-project…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => focus.handOff(() => dialogs.edit(project))}>
          <Pencil />
          Edit project…
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => archive(project)}>
          <Archive />
          Archive project
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={() => focus.handOff(() => dialogs.remove(project))}>
          <Trash2 />
          Delete project…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
