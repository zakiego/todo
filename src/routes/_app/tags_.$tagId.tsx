import { createFileRoute } from '@tanstack/react-router'
import { TagView } from '@/screens/TagView'

// /tags/$tagId, beside the tag list rather than inside it (the trailing _ keeps
// it out of /tags's layout).
export const Route = createFileRoute('/_app/tags_/$tagId')({
  component: TagRoute,
})

function TagRoute() {
  const { tagId } = Route.useParams()
  return <TagView tagId={tagId} />
}
