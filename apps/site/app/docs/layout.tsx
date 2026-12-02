import { DocsLayout } from "fumadocs-ui/layouts/docs"
import { appLink, baseOptions } from "@/lib/layout.shared"
import { source } from "@/lib/source"

export default function Layout({ children }: LayoutProps<"/docs">) {
  // The sidebar already is the docs, so it only keeps the link to the app.
  return (
    <DocsLayout tree={source.getPageTree()} {...baseOptions()} links={[appLink]}>
      {children}
    </DocsLayout>
  )
}
