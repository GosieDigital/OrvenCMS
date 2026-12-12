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
ORVEN_SHOWCASE_MODE=connected ORVEN_API_URL=http://localhost:4000 ORVEN_TOKEN=... pnpm dev
pnpm lint && pnpm typecheck && pnpm test
pnpm test:e2e            # builds, then Playwright against vite preview on :3100 with data/e2e
pnpm build:redact && pnpm test:e2e:redact   # same app on TanStack Redact
pnpm format              # Prettier; the root .prettierignore excludes this folder
pnpm test:live           # opt-in, needs ORVEN_LIVE_API_URL + ORVEN_LIVE_TOKEN (localhost only)
pnpm test:e2e:connected  # opt-in, needs ORVEN_E2E_API_URL + ORVEN_E2E_TOKEN (localhost only)
```

## Rules

- Two modes, chosen only by `ORVEN_SHOWCASE_MODE` on the server. Demo code paths call
  `assertDemoMode()`. Connected code lives in `src/server/orven` and `/orven/*` routes, and goes
  through the single SDK client in `client.server.ts`. Never add a second HTTP client, never
  send the token to the browser, never fake an operation the API lacks (see
  `docs/SDK-DISCOVERY.md`).
- Server-only code ends in `.server.ts`. Data access goes through
  `server/functions` (Zod `.validator`), then `server/services` (rules, workspace scoping),
  then the `CmsRepository` port. Never query the database from a function or route.
- The workspace comes from the cookie on the server. Never accept a workspace id from the
  client. Every query key starts with `qk.*(ws)` (connected: `qk.orven.*(org)`). In connected
  mode the organization cookie counts only if `organizations.list()` contains it.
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
