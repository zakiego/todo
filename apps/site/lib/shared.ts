import { createGetUrl } from "fumadocs-core/source"

export const appName = "Todo"
export const siteUrl = "https://todo.zakiego.com"
export const githubUrl = "https://github.com/zakiego/todo"
export const headline = "A calm to-do list that understands what you type"
export const siteDescription =
  "An open source, mobile-first to-do app on Cloudflare Workers. Quick add reads dates, tags and priority from what you type, and a focus timer, notes and an assistant over MCP sit beside your tasks."
// The app's own /og.png belongs to the app, so the site's cards live under /og.
export const siteImage = {
  url: "/og/home.png?v=1",
  width: 1200,
  height: 630,
  alt: `${appName}: ${headline.toLowerCase()}`,
}
export const docsRoute = "/docs"
export const docsImageRoute = "/og/docs"
export const docsContentRoute = "/llms.mdx/docs"
// Not /api/search: /api belongs to the app on the same host.
export const searchIndexRoute = "/docs/search.json"

const getContentUrl = createGetUrl(docsContentRoute)

export function getPageMarkdownUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "content.md"]
  return { segments, url: getContentUrl(segments, page.locale) }
}

const getImageUrl = createGetUrl(docsImageRoute)

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "image.png"]
  return { segments, url: getImageUrl(segments, page.locale) }
}
