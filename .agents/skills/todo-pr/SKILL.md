---
name: todo-pr
description: Open a pull request in zakiego/todo the repo's way. Branches from origin/main, runs the checks for the packages touched, makes sure the changelog has the change, and opens a draft PR against main with a TL;DR-first body. Use when asked to "open a PR", "create a PR", "ship this", or "/pd" in the todo repo. Overrides the generic github-create-pr skill here.
---

# Todo PR

## Before pushing

1. The branch is based on `origin/main`, and the PR targets `main`.
2. Commits are Conventional Commits, one logical change each, tests passing at every commit (`docs/style/git.md`). Scopes in use: `tasks`, `focus`, `timer`, `notebook`, `mindmap`, `assistant`, `mcp`, `api`, `sw`, `ui`, `site`. Breaking changes get `!`.
3. Run the checks:
   ```bash
   pnpm check                        # typecheck
   pnpm test                         # vitest
   pnpm preview                      # production build + vite preview, for anything touching SSR or the Worker
   bash scripts/check-style.sh
   ```
4. Changelog: if the change is user-visible, `## Unreleased` in `apps/site/content/docs/changelog.mdx` has its line (`todo-changelog`), one short sentence. `node scripts/release.ts check` passes. Don't bump the version in the PR: that happens in the release PR (`todo-release`).
5. Schema changed? Edit `src/db/schema.ts`, run `pnpm db:generate`, and never edit a migration that has shipped.
6. An MCP tool changed? The README tool list and the assistant's lists (`src/server/assistant/tools.ts`, `labels.ts`) are updated.
- Visible change? You have before and after screenshots.
- No em dashes in code, comments, docs or the PR. English everywhere.

## Open it

- Draft, assigned to `zakiego`, labels picked from `gh label list`.
- Body through `--body-file`, never inline. No session links.
- Title is the main commit's subject, Conventional Commits style.

```bash
gh pr create --draft --base main --assignee zakiego --label <label> --title "<type(scope): subject>" --body-file /tmp/todo-pr.md
```

Body shape (one line per paragraph, GitHub reflows them):

```md
TL;DR: <one or two sentences on what changes for someone using Todo>

## What changed
- <one line per logical change>

## How I checked
- <commands run and their result>
- <screenshots for visible changes>

## Changelog
<the Unreleased lines this PR adds, or "None: internal only">
```

Right after `gh pr create`, end the changelog line with the new PR's link (`([#N](https://github.com/zakiego/todo/pull/N))`), commit it as `docs(changelog): link the PR` and push.

When the user asked for the PR, push and create it without showing a draft first, then send the link. Otherwise show the title and body and wait.
