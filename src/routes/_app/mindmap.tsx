import { createFileRoute } from '@tanstack/react-router'
import { mindmapsQuery } from '@/hooks/queries'
import { MindmapList } from '@/screens/Mindmap'

// The list of mindmaps. Each one opens at /mindmap/$mindmapId.
export const Route = createFileRoute('/_app/mindmap')({
  // Started here, not waited on: offline, the screen still opens.
  loader: ({ context }) => void context.queryClient.prefetchQuery(mindmapsQuery),
  head: () => ({ meta: [{ title: 'Mindmaps · Todo' }] }),
  component: MindmapList,
})
