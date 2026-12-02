# Security policy

Todo holds your tasks, notes and the tokens that reach them, so security reports get priority.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub: go to the [Security tab](https://github.com/zakiego/todo/security/advisories/new) and choose "Report a vulnerability". Only the maintainer sees the report.

Include what you found, how to reproduce it, and what an attacker could do with it. A proof of concept helps but isn't required.

Please don't test against https://todo.zakiego.com beyond what's needed to show the problem, and never read or change data that isn't yours.

You'll get a reply within 7 days. Once a fix ships, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Only the latest release gets security fixes. Until the first release is tagged, that's the latest commit on `main`.

## Scope

In scope:

- The web app and its Worker (`src/`), including sign-in, the MCP endpoint (`/api/mcp`) and the REST API (`/api/v1`)
- The service worker and push notifications (`src/sw.js`)
- The scripts that mint tokens and copy data (`scripts/`)

Out of scope:

- The AI gateway you point `GATEWAY_URL` at, and any MCP server you connect in Settings
- Reports that need a compromised Cloudflare account or a malicious admin of the same deployment

## How Todo protects data

- Every query is scoped to the signed-in account's `user_id`.
- Personal tokens are stored as their SHA-256 hash, never as the token.
- Bearer tokens for MCP servers you connect are sealed with AES-GCM under a key derived from `BETTER_AUTH_SECRET`.
- Google Calendar access is read-only, and its OAuth tokens are encrypted at rest.
