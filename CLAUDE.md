# CLAUDE.md

Guidance for Claude Code (and other AI coding agents) working in this repository. Keep it accurate.
If something here is wrong, fix it in the same change.

## What this is

OrvenCMS is an open-source, API-first, multi-tenant headless CMS for hospitality. It is a **modular
monolith** in a **pnpm + Turborepo** monorepo, written in strict TypeScript (ESM, Node 22). Start
with `docs/architecture/overview.md` and the ADRs in `docs/architecture/decisions/`.

## Commands

```bash
pnpm install                # once; Node >= 22.12, pnpm 10 via corepack
pnpm check                  # graph + format + lint + typecheck + test + build (what CI's quality job runs)
pnpm lint | typecheck | test | build
pnpm test:integration       # needs ORVEN_TEST_DATABASE_URL (PostgreSQL 16, CREATEDB privilege)
pnpm test:e2e               # Playwright; builds server + admin first
pnpm --filter @orven/<name> <script>   # one package, e.g. pnpm --filter @orven/gastronomy test
pnpm infra:up               # local PostgreSQL via docker compose
pnpm db:migrate && pnpm db:seed && pnpm dev
```

Typecheck, lint and tests work **without building** because packages export an `@orven/source`
condition that points to `src/`. Only `build` writes `dist/`.

## Map

- `packages/core`: errors (`OrvenError` and subclasses), UUIDv7 `generateId`, `ResourceScope`,
  event bus, `createRuntime`
- `packages/permissions`: roles, permissions, `TenantContext` (`createTenantContext`,
  `assertTenantContext`, `assertCanManageRole`), `can` / `authorize` / `resolveAccess`
- `packages/auth`: `Authenticator` port; OIDC + local JWT adapters; scrypt password hashing,
  token hashing and signed tokens
- `packages/accounts`: deployment modes, setup wizard, local accounts, sessions, members,
  recovery; in-memory stores under `@orven/accounts/testing`
- `packages/content`: schema registry (fields, components, blocks, templates, content types),
  content service (entries, versions, preview, delivery, media); `@orven/content/testing`
- `packages/gastronomy`: domain schemas, ports (`ports.ts`), use cases (`service.ts`), tenant
  resolution (`tenancy.resolve`), gastronomy content blocks (`content.ts`); in-memory repos under
  `@orven/gastronomy/testing`
- `packages/database`: migrations (`src/migrations`), Kysely types (`src/schema.ts`), repositories
- `packages/api`: Hono routes (`src/routes`), schemas, problem+json, `createApi`
- `packages/plugins`: manifest, `definePlugin`, host (`createPluginModules`), content contributions
- `apps/server`: composition root (`application.ts`), env config (`config.ts`), CLIs (`src/cli`:
  migrate, seed, token, admin recovery), admin static serving
- `apps/admin`: React SPA using `@orven/sdk`
- `examples/tanstack-start`: standalone showcase (its own pnpm project and `CLAUDE.md`), a
  client of the API through `@orven/sdk`; in connected mode it signs users in with OrvenCMS
  sessions
- `tests/integration`: real server + PostgreSQL tests of the vertical slice, tenancy, RBAC

## Rules that matter

1. **Package boundaries** (ADR 0003): import only via `@orven/<name>` and the dependency table in
   `scripts/check-package-graph.mjs`. No deep imports (`@orven/x/src/...`), no relative paths
   across packages. Domain packages never import infrastructure.
2. **Tenancy is enforced on the server** (ADR 0006, 0009; no PostgreSQL RLS). Use cases take a
   `TenantContext` (created only by `tenancy.resolve` / `createTenantContext`), call
   `assertTenantContext`, load resources inside the organization (404), check
   `tenant.require(permission, scope)` (403) and apply `tenant.accessFilter()`. Every tenant table
   has `organization_id` and composite FKs. Never rely on the frontend for scoping. See
   `docs/development/tenant-isolation.md`.
3. **Validation with Zod** at the edges. Domain schemas live in the domain package. The API reuses
   them, and OpenAPI is generated from them (`.meta({ id })` names components).
4. **Errors**: throw `OrvenError` subclasses. The API maps them to RFC 9457 problem+json.
   A conflict that clients must tell apart carries a stable `reason` from `CONFLICT_REASONS`
   (`@orven/core`), e.g. `stale_revision`, `slug_taken`. Never make message text a contract.
   Contract changes update `packages/api/openapi.json` (`pnpm --filter @orven/api test -u`).
5. **Plugins are not sandboxed** (ADR 0008). Never claim or imply isolation.
6. **Migrations** are append-only once merged. Keep `schema.ts` in sync.
7. **Auth**: `ORVEN_DEPLOYMENT_MODE` is required. Never add default credentials or a way to reopen
   setup; recovery is the operator CLI (ADR 0010). Cookie-authenticated unsafe requests need CSRF.
8. **No secrets** in the repo. `.env` is git-ignored, and `.env.example` holds placeholders only.
   Logs redact tokens.

## Conventions

- ESM everywhere. Relative imports inside a package use the `.js` extension.
- `noUncheckedIndexedAccess` is on: indexed access may be `undefined`, so handle it.
- Unit tests are `*.test.ts` next to the source. Database tests are `*.integration.test.ts` (run by
  `test:integration`, not `test`).
- New environment variables go into `apps/server/src/config.ts` (Zod), `.env.example`, and, if tests
  read them, `turbo.json` `env` (Turborepo strict env mode).
- Prettier: single quotes, width 100, trailing commas. Run `pnpm format`.
- Conventional Commits.

## Working agreement for agents

- Specialist agent definitions are in `.claude/agents/`. Ownership and handoffs are summarized in
  `AGENTS.md`.
- Before finishing: run the relevant checks and report **exactly** what ran and what passed. Never
  claim a test passed without running it.
- Don't overwrite existing work, skip tests, or weaken lint or TypeScript settings to get green.
- Status vocabulary for docs and reports: _Fully implemented_, _Foundation created_, _Prepared_,
  _Not yet implemented_ (see `docs/roadmap.md`).
