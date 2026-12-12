# OrvenCMS · TanStack Start showcase

A content workspace for an editorial team, built to show how the TanStack libraries fit
together in one product-shaped app. It runs in one of two modes, chosen on the server:

- **Demo** (default): content, media, collections, taxonomy, people, activity, settings and an
  interactive developer-tools section, on real data from a local SQLite database. No
  credentials needed.
- **Connected:** content and media of a real OrvenCMS server, through the workspace
  `@orven/sdk` package. See [docs/SDK-INTEGRATION.md](docs/SDK-INTEGRATION.md).

> **Sign-in.** Demo mode has none: every request acts as one seeded owner account, so run it on
> localhost or a trusted network. In connected mode each person signs in with their own
> OrvenCMS account (self-hosted password sessions). The session stays on the showcase server.
> See [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md). Treat the app as a reference UI, not a
> deployment.

## Quick start

Requires Node ≥ 22.12 and pnpm 10 (`corepack enable`).

```bash
pnpm install
```

```bash
pnpm dev
```

Open http://localhost:3000. The first request creates `data/orven.db` and seeds it with two
workspaces, about 1,350 entries, 53 media files, 9 collections and about 3,900 activity records.
The seed is deterministic.

| Command                                 | What it does                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                              | Dev server with the TanStack devtools                                                                       |
| `pnpm build` then `pnpm start`          | Production build, served with `vite preview` on port 3000                                                   |
| `pnpm db:seed` / `pnpm db:reset`        | Seed the database, or delete it and the uploads, then seed again                                            |
| `pnpm lint` · `pnpm typecheck`          | ESLint (type-aware) and `tsc --noEmit`                                                                      |
| `pnpm test`                             | Vitest: domain, services, repository and React Testing Library tests                                        |
| `pnpm test:e2e`                         | Playwright against a production build with a throwaway database (`data/e2e`)                                |
| `pnpm dev:redact` · `pnpm build:redact` | The same app on TanStack Redact instead of React (see below)                                                |
| `pnpm test:e2e:redact`                  | The e2e suite against the Redact build                                                                      |
| `pnpm check`                            | Format check, lint, typecheck, unit tests and build                                                         |
| `pnpm test:live`                        | Opt-in: services against a local OrvenCMS (`ORVEN_LIVE_API_URL`, `ORVEN_LIVE_EMAIL`, `ORVEN_LIVE_PASSWORD`) |
| `pnpm test:e2e:connected` (`:redact`)   | Opt-in: Playwright in connected mode (`ORVEN_E2E_API_URL`, `ORVEN_E2E_EMAIL`, `ORVEN_E2E_PASSWORD`)         |

Environment variables are optional. `ORVEN_SHOWCASE_DB` sets the SQLite file path and
`ORVEN_SHOWCASE_STORAGE` sets the upload directory. `ORVEN_RUNTIME=redact` switches the runtime.

### Connected mode

The example depends on `@orven/sdk` from this repository (`link:../../packages/sdk`), so run
`pnpm install` at the repository root once as well. Then, with an OrvenCMS server on port 4000:

```bash
ORVEN_SHOWCASE_MODE=connected ORVEN_API_URL=http://localhost:4000 pnpm dev
```

Open http://localhost:3000 and sign in with an OrvenCMS account, for example the owner created
by the OrvenCMS setup wizard or by `pnpm --filter @orven/server admin grant-owner`. Each person
sees only their own organizations and can do only what their role allows. Connected mode offers what the OrvenCMS API offers: organizations
as workspaces, entries of every content type (blog posts with all their fields; other types title
and slug), publishing, and the media library. Collections, taxonomy, authors, users and the
activity log are demo-only, because OrvenCMS has no such resources. Details, variables and
limits: [docs/SDK-INTEGRATION.md](docs/SDK-INTEGRATION.md).

## What's inside

- **Overview:** metrics, weekly publishing chart, review queue and schedule, all computed in
  SQL.
- **Content:** server-paginated TanStack Table with filters, sort, selection, bulk actions,
  resizable and hideable columns, debounced search with highlighted matches, and URL-backed
  state.
- **Editor:** TanStack Form with Zod validation, an async slug check, and draft, publish,
  unpublish, schedule and submit-for-review. It also has dirty-state tracking, a guard against
  leaving with unsaved changes, local crash recovery, Markdown write, split and preview modes,
  and SEO fields.
- **Preview:** `/preview/:id` renders the entry as a reader would see it, plus its delivery JSON.
- **Media Library:** grid and list views, type filter, search, queued uploads, details, alt-text
  editing, copy URL and usage counts. Storage sits behind a `MediaStorage` port.
- **Collections:** CRUD, plus ordered entries with drag and drop and an optimistic reorder.
- **Categories, Tags, Authors, Users:** client tables, create and edit dialogs, and role
  management with last-owner protection.
- **Activity Log:** an infinite, virtualized feed with day headers and filters in the URL.
- **Developer Tools:** a tab per library: a live Query cache inspector, router tree, a 100k-row
  virtual table, a form playground, Pacer timelines, a hotkey registry and recorder, and a
  Markdown playground.
- **Settings:** workspace settings, theme, rebindable shortcuts (persisted) and demo-data reset.

Shortcuts are shown next to the actions they trigger and are listed in Settings:

| Shortcut                 | Action                                              |
| ------------------------ | --------------------------------------------------- |
| `Mod+K`                  | Command palette                                     |
| `Mod+N`                  | New entry, or the item the current page lists       |
| `Mod+S`                  | Save the entry (editor)                             |
| `/`                      | Focus the current list's search                     |
| `G` then `D`/`C`/`M`/`S` | Go to Overview / Content / Media Library / Settings |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): layers, data flow, server functions, tenancy.
- [docs/TANSTACK-INTEGRATIONS.md](docs/TANSTACK-INTEGRATIONS.md): how and where each TanStack
  library is used, what we learned, and the Redact evaluation.
- [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md): tokens, type, components and accessibility.
- [docs/ROADMAP.md](docs/ROADMAP.md): known limitations and what comes next.
- [docs/SDK-DISCOVERY.md](docs/SDK-DISCOVERY.md): what `@orven/sdk` and the API support, with
  evidence.
- [docs/SDK-INTEGRATION.md](docs/SDK-INTEGRATION.md): connected mode, the architecture decision,
  and its tests.
- [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md): OrvenCMS auth and what this example uses.
- [docs/SECURITY.md](docs/SECURITY.md): security review and dependency audit.
- [docs/SECURITY-BACKLOG.md](docs/SECURITY-BACKLOG.md): open security items with priorities.
- [docs/PRODUCTION-READINESS.md](docs/PRODUCTION-READINESS.md): what must hold before a public deployment.

## Stack

`@orven/sdk` (connected mode). TanStack Start, Router, Query, Table, Form, Virtual, Pacer, Hotkeys, Highlight, Markdown,
Devtools and Redact. React 19, TypeScript (strict), Vite 8, Tailwind CSS 4, shadcn/ui on the
UI SDK base (`ui-sdk-rhea` style), Lucide icons, Zod 4, Drizzle ORM with better-sqlite3,
Vitest, React Testing Library and Playwright.

The project was scaffolded with:

```bash
npx shadcn@latest init --preset b27GcrRo --base ui-sdk --template start --pointer
```

The agent skills used to build it (shadcn, ui-sdk, hallmark) are git-ignored under
`.claude/skills`. `skills-lock.json` records the source and commit of each.
