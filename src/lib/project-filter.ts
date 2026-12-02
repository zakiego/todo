// A screen narrowed to one project (the View menu's Project choice): the
// project and its sub-projects, like the project's own page, or the Inbox.
// Shared by the screen that lists the tasks and the screen context, which
// decides where a new task goes and whether it shows here.
import { subtreeIds, type ProjectNode, type ProjectTree } from './project-tree'

/** The filter value for tasks with no project. Project ids never collide with it. */
export const INBOX_FILTER = 'inbox'

export type ProjectFilter =
  | { kind: 'inbox'; matches: (t: { projectId: string | null }) => boolean }
  | { kind: 'project'; projectId: string; matches: (t: { projectId: string | null }) => boolean }

/**
 * The filter `id` stands for, or null for none. A project that's gone (deleted
 * on another device) counts as no filter, so the screen never goes blank over it.
 */
export function projectFilter<P extends ProjectNode>(tree: ProjectTree<P>, id: string | null): ProjectFilter | null {
  if (id === INBOX_FILTER) return { kind: 'inbox', matches: (t) => t.projectId === null }
  if (!id || !tree.byId.has(id)) return null
  const ids = subtreeIds(tree, id)
  return { kind: 'project', projectId: id, matches: (t) => t.projectId !== null && ids.has(t.projectId) }
}
