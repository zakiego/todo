import { createFileRoute } from '@tanstack/react-router'
import { notebooksQuery } from '@/hooks/queries'
import { NotebookList } from '@/screens/Notebook'

// The list of notebooks. Each one opens at /notebook/$notebookId.
export const Route = createFileRoute('/_app/notebook')({
  // Started here, not waited on: offline, the screen still opens.
  loader: ({ context }) => void context.queryClient.prefetchQuery(notebooksQuery),
  head: () => ({ meta: [{ title: 'Notebook · Todo' }] }),
  component: NotebookList,
})
