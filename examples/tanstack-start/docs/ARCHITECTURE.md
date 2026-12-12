# Architecture

The showcase is a single TanStack Start application. Code runs in two places:

- **Browser:** React (or Redact), Router, Query, Table, Form, Virtual, Pacer and Hotkeys.
- **Server:** server functions, services, a repository, and a storage adapter, backed by
  SQLite (demo mode), or server functions and services over `@orven/sdk` (connected mode).

## Modes

`ORVEN_SHOWCASE_MODE` (server environment, parsed once in `src/server/config.server.ts`)
selects the data source. Nothing the browser sends can change it.

| Mode             | Data                           | Routes                                                 | Server code                              |
| ---------------- | ------------------------------ | ------------------------------------------------------ | ---------------------------------------- |
| `demo` (default) | SQLite + local disk            | `/content`, `/media`, `/collections`, …                | `server/services`, `server/repositories` |
| `connected`      | An OrvenCMS server via the SDK | `/orven/content`, `/orven/content/$id`, `/orven/media` | `server/orven/*`                         |

Overview (`/`), Developer Tools and Settings exist in both modes and branch on `shell.mode`. The
`_app` layout redirects routes of the other mode. Demo services and the database connection
call `assertDemoMode()`. Connected mode is described in `SDK-INTEGRATION.md`; the rest of this
page describes the demo stack, which connected mode mirrors at a smaller scale.

It is deliberately layered like a real product, so each layer can be replaced without touching
the others.

```
routes/ + components/        UI. Reads through TanStack Query, writes through mutations.
        │  queryOptions (lib/queries.ts) · server functions (createServerFn)
        ▼
server/functions/*.functions.ts   Thin RPC edge: Zod-validated input, builds the request context.
        ▼
server/services/*.service.ts      Use cases and rules: workspace scoping, conflicts, owners.
        ▼
server/repositories/              CmsRepository port ── SqliteCmsRepository (Drizzle)
server/storage/                   MediaStorage port  ── local-disk adapter
        ▼
SQLite (data/orven.db) · data/uploads
```

## Folders

| Path                                  | Contains                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| `src/routes`                          | File-based routes. `_app` is the shell layout; `preview/` and `uploads/` sit outside it |
| `src/components/<area>`               | Feature components: shell, content, editor, media, taxonomy, developer, …               |
| `src/components/ui`                   | shadcn/ui components on the UI SDK base (generated, then lightly edited)                |
| `src/lib/domain.ts`                   | Zod schemas and types shared by client and server: the single source of truth           |
| `src/lib/queries.ts`, `query-keys.ts` | Query options and the key factory                                                       |
| `src/integrations`                    | Hotkeys registry, the form kit (`useAppForm`), the highlighter, devtools                |
| `src/server`                          | Everything server-only: db, repository, services, functions, storage, seed              |
| `e2e/`                                | Playwright specs                                                                        |

Files that must never reach the client end in `.server.ts`. Start's import protection refuses
to bundle them for the browser.

## Request flow

1. A route loader calls `queryClient.ensureQueryData(...)` (or `ensureInfiniteQueryData`).
   On the server render it runs the server function in-process. The
   `@tanstack/react-router-ssr-query` integration then dehydrates the cache into the HTML.
2. The component reads the same query with `useSuspenseQuery`/`useQuery`, so the client does
   not repeat the request. Navigation preloads on intent, and Query decides freshness
   (`staleTime` 30 s; the router's own preload cache is off).
3. Writes are `useMutation`s that call `POST` server functions. On success they update or
   invalidate the narrowest keys. The collection reorder is optimistic and rolls back on
   error.
4. Search, filter, sort and page state live in the URL. Routes validate them with Zod
   (`validateSearch`), so every list view is linkable and survives a reload.

## Server functions and services

Each server function:

- validates its input with a Zod schema from `lib/domain.ts`;
- builds a `ServiceContext` (repository, storage, workspace, user, clock);
- calls one service function.

Services hold the rules:

- Optimistic concurrency on entries (`expectedUpdatedAt`).
- Slug uniqueness per workspace.
- Tags, authors, media and collection entries must belong to the active workspace.
- The last owner cannot be demoted or removed.
- Publishing dates are kept on bulk actions; scheduled entries keep their time when re-saved.

Expected failures come back as data: `ServiceResult<T> = { ok: true, … } | { ok: false,
code: 'not_found' | 'conflict' | 'validation', message, fieldErrors? }`. The UI maps
`fieldErrors` onto form fields. Unexpected failures throw, and route error boundaries render
them.

Services are plain functions of `(ctx, input)`. `src/test/service-context.ts` builds them
against an in-memory database with a fixed clock, and `services.test.ts` covers the rules above.

## Workspaces (tenancy)

- There are two seeded workspaces. The active one is chosen in the header and stored in an
  HTTP-only cookie.
- The server reads the cookie and re-validates it against the database on every call. The
  client never sends a workspace id to a data function.
- Every workspace-owned table has `workspace_id` and a unique index per workspace where slugs
  apply. Repository queries always filter by it.
- Every query key starts with `['ws', workspaceId]`, so switching workspaces cannot show cached
  data from the other one.
- Authors are shared across workspaces as bylines; their entry counts are per workspace.

This is scoping for a demo. Demo mode has no authentication, and every request is the seeded
owner `usr_local`. Connected mode signs each visitor in with their own OrvenCMS session
(`AUTHENTICATION.md`). The OrvenCMS server in this repository has the real tenancy model; see
`docs/development/tenant-isolation.md` at the repository root.

## Data

- **Schema:** Drizzle schema in `src/server/db/schema.ts`. Migrations are in `drizzle/`,
  generated with `pnpm db:generate` and applied automatically when the database opens.
- **Repository:** `CmsRepository` (`repositories/cms-repository.ts`) is the port, and
  `createSqliteCmsRepository` is the only adapter. Aggregates (counts, usage, dashboard series)
  are SQL, not JavaScript loops.
- **Gotcha (Drizzle):** a correlated subquery inside a single-table `select` renders
  unqualified column names, so `"id"` in the subquery binds to the inner table and every count
  silently becomes wrong. Counts per category, tag, collection and media usage are therefore
  raw SQL with qualified names, for example
  `(SELECT count(*) FROM content_entries ce WHERE ce.category_id = "categories"."id")`. The
  taxonomy-count tests in `services.test.ts` guard this.
- **Seed:** `src/server/seed` produces a deterministic corpus for a hospitality group: articles,
  guides, news, recipes and pages, with generated SVG "plates" as media. It writes 53 media files and
  about 1,350 entries, so lists, pagination and virtualization have real volume. The seeded
  code samples mention `ORVEN_API_URL` and `ORVEN_DELIVERY_TOKEN` as text only; the app reads
  neither.
- **Media:**
  - Bytes go through `MediaStorage` (`put`, `get`, `delete`). The UI and services never touch
    the filesystem.
  - `/uploads/$` is a server route that streams files through the adapter. Keys are validated
    against path traversal.
  - Uploads are checked server-side: an allowed MIME type, a size limit, and a file signature
    that must match the declared type.

## Client concerns

- **Shell:** `_app.tsx` loads the shell query (workspace, user, counts, notifications) once.
  The sidebar, header, breadcrumbs (from route `staticData`/loader `crumb`) and command palette
  read from it.
- **Hotkeys:** one registry, `integrations/hotkeys.ts`, declares every shortcut with a name and
  group. `HotkeysProvider` applies user overrides from `localStorage`. Components register
  handlers with `useHotkey(appHotkeys[id], …)` and display bindings with `<AppHotkeyKbd>`, so
  rebinding in Settings updates the labels too. `Mod+N` is registered once, and pages override
  its target through `useNewActionOverride`.
- **Forms:** `integrations/form.tsx` creates the app's form kit (`createFormHook`) with
  field components wired to shadcn `Field` primitives and accessible error output.
- **Theme:** `lib/theme.tsx` supports light, dark and system. An inline boot script sets the
  class before hydration to avoid a flash.
- **Runtime:** `vite.config.ts` swaps React for TanStack Redact when `ORVEN_RUNTIME=redact`
  (see TANSTACK-INTEGRATIONS.md).

## Testing

| Layer          | Tool                                   | Where                                                                                |
| -------------- | -------------------------------------- | ------------------------------------------------------------------------------------ |
| Domain/helpers | Vitest                                 | `src/lib/*.test.ts`, `src/integrations/hotkeys.test.ts`                              |
| Services + SQL | Vitest, in-memory SQLite               | `src/server/services/services.test.ts`                                               |
| Connected mode | Vitest, real SDK over a fake API       | `src/server/orven/*.test.ts`, `src/server/config.server.test.ts`                     |
| Live (opt-in)  | Vitest against a local OrvenCMS        | `src/server/orven/orven.live.test.ts`                                                |
| Components     | Vitest + React Testing Library (jsdom) | `src/components/app/*.test.tsx`                                                      |
| End to end     | Playwright (production build)          | `e2e/*.spec.ts`; any browser console error fails a test                              |
| E2E connected  | Playwright against a local OrvenCMS    | `e2e/connected/*.spec.ts`: sign-in, sessions, organizations, content (opt-in; in CI) |

## Security notes

- See `SECURITY.md` for the full review. Neither mode needs secrets in its configuration.
  Connected mode keeps each visitor's OrvenCMS session in an HttpOnly cookie that only the
  server reads. `.env*` and `data/` are git-ignored.
- All writes are server functions with Zod-validated input. The server decides the workspace
  and the acting user.
- Upload size and type are enforced on the server, and storage keys are validated.
- Markdown is rendered by `@tanstack/markdown` without raw HTML passthrough.
- Server functions are protected by the CSRF middleware in `src/start.ts` (same-origin checks). Demo mode has
  no visitor authentication: do not expose it on a network.
