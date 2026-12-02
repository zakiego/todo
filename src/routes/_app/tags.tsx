import { createFileRoute } from '@tanstack/react-router'
import { Tags } from '@/screens/Tags'

export const Route = createFileRoute('/_app/tags')({
  component: Tags,
})
