import { createFileRoute } from '@tanstack/react-router'
import { mindmapsQuery } from '@/hooks/queries'
import { MindmapView } from '@/screens/Mindmap'

// One mindmap, beside the list rather than inside it (the trailing _ keeps it
// out of /mindmap's layout).
export const Route = createFileRoute('/_app/mindmap_/$mindmapId')({
  loader: ({ context }) => void context.queryClient.prefetchQuery(mindmapsQuery),
  head: () => ({ meta: [{ title: 'Mindmap · Todo' }] }),
  component: MindmapRoute,
})

function MindmapRoute() {
  const { mindmapId } = Route.useParams()
  return <MindmapView key={mindmapId} id={mindmapId} />
}
