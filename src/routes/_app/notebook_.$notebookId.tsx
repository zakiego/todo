import { createFileRoute } from '@tanstack/react-router'
import { notebooksQuery } from '@/hooks/queries'
import { NotebookView } from '@/screens/Notebook'

// One notebook, beside the list rather than inside it (the trailing _ keeps it
// out of /notebook's layout).
export const Route = createFileRoute('/_app/notebook_/$notebookId')({
  loader: ({ context }) => void context.queryClient.prefetchQuery(notebooksQuery),
  head: () => ({ meta: [{ title: 'Notebook · Todo' }] }),
  component: NotebookRoute,
})

function NotebookRoute() {
  const { notebookId } = Route.useParams()
  // Not keyed by the id: turning to the next notebook keeps full screen open.
  return <NotebookView id={notebookId} />
}
