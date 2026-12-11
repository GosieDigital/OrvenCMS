# CLAUDE.md: TanStack Start showcase

A standalone pnpm project inside the OrvenCMS repository. It is **not** a workspace package,
it does not import `@orven/*`, and the root package-graph rules do not apply here. Read
`README.md` and `docs/ARCHITECTURE.md` first.

## Commands (run from this directory)

```bash
pnpm install
pnpm dev                 # http://localhost:3000, seeds data/orven.db on first request
pnpm lint && pnpm typecheck && pnpm test
pnpm test:e2e            # builds, then Playwright against vite preview on :3100 with data/e2e
pnpm build:redact && pnpm test:e2e:redact   # same app on TanStack Redact
pnpm format              # Prettier; the root .prettierignore excludes this folder
```

## Rules

- Server-only code ends in `.server.ts`. Data access goes through
  `server/functions` (Zod `.validator`), then `server/services` (rules, workspace scoping),
  then the `CmsRepository` port. Never query the database from a function or route.
- The workspace comes from the cookie on the server. Never accept a workspace id from the
  client. Every query key starts with `qk.*(ws)`.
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
