# CLAUDE.md: TanStack Start showcase

A standalone pnpm project inside the OrvenCMS repository. It is **not** a workspace package,
and the root package-graph rules do not apply here. It imports exactly one OrvenCMS package,
`@orven/sdk` (`link:../../packages/sdk`, resolved to source via the `@orven/source` condition),
Runtime imports of it stay in `src/server/**`; files under `src/lib` may only use
`import type` (erased from the browser bundle). Read `README.md`,
`docs/ARCHITECTURE.md` and `docs/SDK-INTEGRATION.md` first.

## Commands (run from this directory)

```bash
pnpm install             # also run once at the repository root (the linked SDK needs it)
pnpm dev                 # http://localhost:3000, demo mode, seeds data/orven.db on first request
ORVEN_SHOWCASE_MODE=connected ORVEN_API_URL=http://localhost:4000 pnpm dev   # sign in at /sign-in
pnpm lint && pnpm typecheck && pnpm test
pnpm test:e2e            # builds, then Playwright against vite preview on :3100 with data/e2e
pnpm build:redact && pnpm test:e2e:redact   # same app on TanStack Redact
pnpm format              # Prettier; the root .prettierignore excludes this folder
pnpm test:live           # opt-in: ORVEN_LIVE_API_URL, ORVEN_LIVE_EMAIL, ORVEN_LIVE_PASSWORD (localhost only)
pnpm test:e2e:connected  # opt-in: ORVEN_E2E_API_URL, ORVEN_E2E_EMAIL, ORVEN_E2E_PASSWORD (+ optional
                         # ORVEN_E2E_VIEWER_EMAIL/_PASSWORD); localhost only
```

## Rules

- Two modes, chosen only by `ORVEN_SHOWCASE_MODE` on the server. Production refuses to start
  without it (never default to the demo there). Demo code paths call `assertDemoMode()` first,
  before any side effect. Connected code lives in `src/server/orven` and `/orven/*` routes, and goes
  through the per-request SDK client in `client.server.ts` (`getRequestOrvenClient()`, carrying
  the visitor's own OrvenCMS session). Never add a second HTTP client, a shared or cached
  client, or a service token. Never send the session token or CSRF token to the browser, and
  never fake an operation the API lacks (see `docs/SDK-DISCOVERY.md`).
- Authentication is OrvenCMS's own (`docs/AUTHENTICATION.md`, `docs/PHASE-3A-ADR.md`). The
  showcase keeps the session in `session.server.ts` and adds no token format, session store or
  expiry of its own. Server functions that call OrvenCMS go through `endSessionIfSignedOut` /
  `endSessionIfUnauthorized` (`guard.server.ts`), so a 401 ends in a sign-in redirect.
- `src/start.ts` lists the request middleware. Keep `csrfMiddleware` in it: Start adds no
  default once that file exists. Frame protection is set there too.
- Conflicts map by the API's `reason` (`errors.ts`), never by message text.
- In components, call connected server functions inside `useMutation`/queries, not through
  `useServerFn`: the router's cache handler then adds the return path and skips the editor's
  unsaved-changes prompt.
- While the connected editor has unsaved changes it takes session-ended redirects itself
  (`src/lib/session-recovery.ts`) and asks for the password in place. Drafts stay in memory:
  never write entry content to `localStorage`, `sessionStorage`, IndexedDB or cookies.
- Server-only code ends in `.server.ts`. Data access goes through
  `server/functions` (Zod `.validator`), then `server/services` (rules, workspace scoping),
  then the `CmsRepository` port. Never query the database from a function or route.
- Demo mode: the workspace comes from the cookie on the server. Connected mode: each tab sends
  the organization and user it shows (`src/lib/tab-context.ts`, `docs/ADR-0003-PER-TAB-CONTEXT.md`).
  The server accepts an organization id (header or cookie) only if `organizations.list()`
  contains it, never falls back for a tab's id, and refuses a tab of another user. Never use a
  client-sent id without that check, and never let one widen access. Every query key starts
  with `qk.*(ws)` (connected: `qk.orven.*(org)`).
- Services return `ServiceResult` for expected failures and throw for bugs.
- Shared schemas and types live in `src/lib/domain.ts`; reuse them on both sides.
- New shortcuts go in `src/integrations/hotkeys.ts` only. Show them with `<AppHotkeyKbd>`.
- UI primitives come from `src/components/ui` (shadcn, UI SDK base). Restyle through tokens in
  `src/styles.css`, not one-off colors. See `docs/DESIGN-SYSTEM.md`.
- Strict TypeScript, no `any`. Do not weaken lint or TS settings. The generated files
  `src/routeTree.gen.ts` and `src/components/ui/*` may need small type fixes; keep them
  minimal.
- Library gotchas are documented: Form async validation and submit, `useAsyncQueuer` under
  StrictMode, and Table v9 features in `docs/TANSTACK-INTEGRATIONS.md`; Drizzle correlated
  subqueries in `docs/ARCHITECTURE.md`. Read them before touching those areas.
- Report exactly which checks ran and their results.
