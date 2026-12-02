# Contributing

Thanks for looking. Todo is a personal project with one maintainer, so small, focused pull requests get reviewed fastest. For anything bigger than a bug fix, open an issue first so we can agree on the approach.

## Setup

See [Development](README.md#development) in the README. In short: Node (the version in `package.json` `engines`), pnpm (the version in `packageManager`), then `pnpm install`, `pnpm cf-typegen` and `pnpm db:migrate:local`.

## Before you open a PR

```bash
pnpm check
pnpm test
pnpm build
bash scripts/check-style.sh
node scripts/release.ts check
```

CI runs the same checks. For anything that touches server rendering or the Worker entry, also run `pnpm preview`: `pnpm dev` doesn't catch a crash in the Worker's global scope.

## Conventions

- Commits, branches, pull requests and changelog entries follow [docs/style/git.md](docs/style/git.md). In short: [Conventional Commits](https://www.conventionalcommits.org), one logical change per commit, and a change someone using Todo would notice adds one line under `## Unreleased` in `apps/site/content/docs/changelog.mdx`.
- Text follows [docs/style/writing.md](docs/style/writing.md), code follows [docs/style/code.md](docs/style/code.md), and anything visible follows [docs/style/ui.md](docs/style/ui.md). `bash scripts/check-style.sh` checks the writing rules.
- Schema changes go in `src/db/schema.ts`, then `pnpm db:generate` writes the migration. Never edit a migration that has shipped.
- An MCP tool change also updates the README's tool list and the in-app assistant's tool lists (`src/server/assistant/tools.ts`, `labels.ts`).
- Don't put real names, phone numbers, emails or tokens in tests, fixtures or docs. Use placeholders that are plainly made up.

`AGENTS.md` has the full set of conventions.

## Security

Found a vulnerability? Don't open an issue or a pull request. Follow [SECURITY.md](SECURITY.md).

## Code of conduct

Taking part means following the [code of conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree your work is released under the [MIT License](LICENSE).
