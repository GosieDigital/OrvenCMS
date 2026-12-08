# 0004 – PostgreSQL and Kysely

- Status: Accepted
- Date: 2026-12-08

## Context

OrvenCMS stores relational, tenant-scoped data with strong integrity needs (allergens on dishes,
ownership chains organization → brand → location), plus flexible structures (opening hours,
localized fields, plugin data). We need one database that self-hosters can run anywhere, and a data
access layer that keeps SQL visible and type-safe.

## Decision

- **PostgreSQL 16+** is the only supported database. We rely on `jsonb`, `UNIQUE NULLS NOT DISTINCT`
  (PG 15+), `CHECK` constraints, and composite foreign keys.
- **Kysely** is the query builder: type-safe SQL with no runtime model layer and no code
  generation. Table types live in `packages/database/src/schema.ts`. `CamelCasePlugin` maps
  `snake_case` columns to `camelCase` properties.
- **Migrations** are ordered TypeScript modules in a static registry
  (`packages/database/src/migrations`) that run raw SQL through Kysely's `Migrator`. They are
  forward-only in production. `down` exists for local development. Migration state is kept in
  `orven_migrations` with a lock table, so concurrent starts are safe.
- **Tenant integrity in the schema**: child tables carry `organization_id`, and foreign keys are
  composite (`(organization_id, brand_id) → brands(organization_id, id)`). The database itself
  rejects a location that points to another organization's brand.
- **IDs** are UUIDv7, generated in the application (monotonic within a process), so they sort by
  time and keyset pagination is stable.
- Database errors are mapped to domain errors (`23505` → `ConflictError`, etc.) inside the adapter,
  so no driver error codes leak past it.

## Consequences

- Queries are explicit SQL with full type inference. There is no lazy loading and no hidden N+1.
- Schema changes need a migration and a matching edit to `schema.ts`. Integration tests run
  migrations against a fresh database every time, so drift shows up quickly.
- PostgreSQL row-level security (RLS) is **not** used yet. Tenancy is enforced in the service layer
  plus composite FKs (ADR 0006). RLS is a candidate for defense in depth.

## Alternatives considered

- **Prisma / Drizzle**: Prisma's generated client and its own migration engine are heavier and hide
  SQL. Drizzle is close to Kysely. Kysely won on its minimal runtime and plain-SQL migrations.
- **MySQL / SQLite**: no composite-FK-plus-jsonb sweet spot. SQLite is not suited to multi-tenant
  servers.
