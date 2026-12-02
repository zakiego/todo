// Server functions for tasks, thin wrappers that authenticate the request and
// delegate to the shared services layer.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/tasks'

export const fetchTasks = createServerFn({ method: 'GET' })
  .validator(svc.taskFilterInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.listTasks(getDb(), userId, data)
  })

export const fetchTaskDetail = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.getTaskDetail(getDb(), userId, data.id)
  })

// Accepts an optional client-generated `id` (from the TanStack DB collection) so
// an optimistic row keeps a stable key; the shared schema stays MCP-clean.
export const createTask = createServerFn({ method: 'POST' })
  .validator(svc.taskInput.extend({ id: z.string().optional() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    const { id, ...input } = data
    return svc.createTask(getDb(), userId, input, { id })
  })

export const updateTask = createServerFn({ method: 'POST' })
  .validator(svc.taskUpdateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.updateTask(getDb(), userId, data)
  })

// Apply the same kind of patch to several tasks in one request, rescheduling
// everything overdue, say, and hand back the rows it changed, so the client
// can write them into its collection instead of refetching the list.
export const updateTasks = createServerFn({ method: 'POST' })
  .validator(svc.bulkUpdateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    const { updated, errors } = await svc.bulkUpdateTasks(getDb(), userId, data)
    return { tasks: await svc.getTasks(getDb(), userId, updated.map((u) => u.id)), errors }
  })

export const toggleTask = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string(), completed: z.boolean() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setCompleted(getDb(), userId, data.id, data.completed)
  })

export const deleteTask = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string(), deleteChildren: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteTask(getDb(), userId, data.id, { deleteChildren: data.deleteChildren })
  })

// Delete several tasks in one request; their sub-tasks are orphaned to
// top-level, as a single delete does.
export const deleteTasks = createServerFn({ method: 'POST' })
  .validator(svc.bulkDeleteInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.bulkDeleteTasks(getDb(), userId, data)
  })

// Attach / re-parent / detach a task as a sub-task (child issue), at any depth.
// Delegates to the service, which blocks cycles and keeps the moved sub-tree's
// project in sync with its new parent's.
export const setParent = createServerFn({ method: 'POST' })
  .validator(svc.setParentInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setParent(getDb(), userId, data)
  })

// Relate two tasks, or take the link off. It's two-way, so both rows change,
// and both come back for the client to write into its collection.
export const addRelation = createServerFn({ method: 'POST' })
  .validator(svc.relationInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.addRelation(getDb(), userId, data)
  })

export const removeRelation = createServerFn({ method: 'POST' })
  .validator(svc.relationInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.removeRelation(getDb(), userId, data)
  })

export const reorderTasks = createServerFn({ method: 'POST' })
  .validator(z.object({ orderedIds: z.array(z.string()) }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.reorderTasks(getDb(), userId, data.orderedIds)
  })

export const addSubtask = createServerFn({ method: 'POST' })
  .validator(svc.subtaskInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.addSubtask(getDb(), userId, data)
  })

export const toggleSubtask = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string(), completed: z.boolean() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setSubtaskCompleted(getDb(), userId, data.id, data.completed)
  })

export const renameSubtask = createServerFn({ method: 'POST' })
  .validator(svc.subtaskRenameInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.renameSubtask(getDb(), userId, data)
  })

export const deleteSubtask = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteSubtask(getDb(), userId, data.id)
  })

export const addTaskLink = createServerFn({ method: 'POST' })
  .validator(svc.taskLinkInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.addTaskLink(getDb(), userId, data)
  })

export const deleteTaskLink = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteTaskLink(getDb(), userId, data.id)
  })
