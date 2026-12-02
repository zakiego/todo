# Todo site: design contract

What's specific to Todo's public site (`apps/site`). The shared rules are in `docs/style/ui.md` and `docs/style/writing.md`. The finish gate checks against both.

## Audience and task

People who land on todo.zakiego.com: someone curious about what Zaki built, an engineer who wants to run their own copy, and Zaki on his way into the app. Nobody here is buying anything, and sign-up is closed on this instance.

Primary task: understand in one screen what Todo does, then read the docs or open the app. Everything about internals lives in the docs, and the landing page links there instead of repeating it.

## Category default and its opposite

- Default: a productivity SaaS landing. A big promise, "Start free", a logo wall, a pricing table, testimonials.
- Predictable opposite: a README rendered as a page.
- Neither. Todo's own idea is a calm list that reads what you type, so the first screen is the headline, one sentence with a real quick add example, and a real screenshot of Today.

## Landing page shape

- Hero: the "Experimental" tag, the headline, one sentence, "Read the docs" (primary) and "Open the app" (to `/app`), then the Today screenshot in a framed stage with its caption. A phone gets the phone screenshot, narrow enough that it and its caption fit in one screen.
- Two middle sections with a two-tone heading and three cards each, every card linking to the docs page that explains it: quick add, Focus and notes, then the assistant, MCP and REST, and deployment.
- A closing line with the docs and app pills at 44px.
- The footer: the domain, who built it, then Docs, Changelog, GitHub and `llms.txt`.

## Content rules

- No sign-up, no pricing, no customers, no testimonials, no invented numbers.
- Every claim comes from the repo: README, AGENTS.md and the code.
- Screenshots come from a local dev server with made-up projects and tasks (Home, Work, Garden club) and the local `dev@example.com` user, never from the live instance.

## Look

Follows `docs/style/ui.md` for the frame, type, controls, header, footer, motion and metadata. Specific to Todo:

- Colors are the app's, not the shared dark neutrals: warm paper (`oklch(98.8% 0.005 85)`) in light and a warm near-black (`oklch(15.5% 0.005 75)`) at night, from `src/styles/app.css`, so the site and the app read as one product.
- The landing page isn't part of the site. It's the app's own route (`src/screens/Welcome.tsx`, served at `/`), with live stageshow demos drawn from the app's components, so it follows the app's theme. The site is the docs at `/docs`, and `scripts/merge-site.mjs` refuses a site build that ships its own `/index.html`.
- One accent hue: the app's amber (`--brand`), for the focus ring and text selection only. The "Experimental" dot is amber too.
- Mark: the app's icon (`public/favicon.svg`), an amber dot on an ink tile. The tile stays ink in both themes.
- Mono face: JetBrains Mono, the app's mono, in place of Geist Mono.
- Social cards are on the warm paper, like the app's own `og.png`, and live under `/og/` so they don't collide with it.

## Docs

- The docs use the app's warm neutrals and amber (`apps/site/app/global.css`) and its faces, Inter and JetBrains Mono.
- They follow the system theme, with a switch.
- Order: Overview, Quick start, Configuration, Deployment, Features tour, then the guides, the reference pages and the changelog last (`content/docs/meta.json`).

## Same host as the app

The site is a static export (`apps/site/out/`) served by the app's Worker as static assets, at `/` and `/docs`.

- It never uses `/app`, `/api`, `/login`, `/signup`, `/assets`, `/.well-known`, `/sw.js` or `/manifest.webmanifest`. The search index is `/docs/search.json`, not `/api/search`.
- It ships no file the app's `public/` already has. It links the app's favicons, `apple-touch-icon.png` and web manifest instead of shipping its own, and `robots.txt` and `sitemap.xml` stay with the app.
- The home page sends a visit opened from a Home Screen icon, or with a `task` or `new` query parameter, on to `/app` before it paints, so old installed icons and old notification links still open the app.

## States and sizes

- Static pages, so no loading or error states of their own. Images carry width and height so nothing shifts, and have real alt text.
- Works at 390, 768, 1024 and 1440 wide. Long code lines wrap inside their block.

## Motion

- The headline, the sentence and the stage rise in once on load, behind `prefers-reduced-motion: no-preference`. Nothing loops.
