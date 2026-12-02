// Server functions for the Notebook: thin wrappers that authenticate the
// request and delegate to the shared services layer.
import { createServerFn } from '@tanstack/react-start'
import { getDb } from '@/db'
import { requireUserId } from './session'
import * as svc from './services/notebook'

export const fetchNotebooks = createServerFn({ method: 'GET' }).handler(async () => {
  const userId = await requireUserId()
  return svc.listNotebooks(getDb(), userId)
})

export const fetchNotebook = createServerFn({ method: 'GET' })
  .validator(svc.notebookIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.getNotebook(getDb(), userId, data)
  })

export const createNotebook = createServerFn({ method: 'POST' })
  .validator(svc.notebookCreateInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.createNotebook(getDb(), userId, data)
  })

export const saveNotebookText = createServerFn({ method: 'POST' })
  .validator(svc.notebookTextInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.setNotebookText(getDb(), userId, data)
  })

export const renameNotebook = createServerFn({ method: 'POST' })
  .validator(svc.notebookRenameInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.renameNotebook(getDb(), userId, data)
  })

export const deleteNotebook = createServerFn({ method: 'POST' })
  .validator(svc.notebookIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId()
    return svc.deleteNotebook(getDb(), userId, data)
  })
