import { createMDX } from "fumadocs-mdx/next"

const withMDX = createMDX()

/** @type {import('next').NextConfig} */
const config = {
  // A fully static site: `next build` writes it to out/, which the app's Worker
  // serves as static assets at / and /docs. Nothing runs on a server.
  output: "export",
  images: { unoptimized: true },
  reactStrictMode: true,
}

export default withMDX(config)
